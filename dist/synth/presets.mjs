// Project templates are optional local, same-origin files; the public build includes no media.
// The private manifest refers to existing user-provided song project and notation only.
const root = new URL('../projects/', import.meta.url);
export async function fetchPresets(fetcher = fetch) {
  try {
    const r = await fetcher(new URL('presets.json', root));
    if (!r.ok) return [];
    const v = await r.json();
    return Array.isArray(v.presets)
      ? v.presets
          .filter(
            (x) =>
              x &&
              typeof x.id === 'string' &&
              /^[a-z0-9-]+$/.test(x.id) &&
              typeof x.title === 'string' &&
              /^[a-zA-Z0-9_.-]+\.vocaflow$/.test(x.project) &&
              /^[a-zA-Z0-9_.-]+\.ustx$/.test(x.score)
          )
          .slice(0, 20)
      : [];
  } catch {
    return [];
  }
}
export async function fetchPreset(p, fetcher = fetch) {
  if (!p || !/^[a-zA-Z0-9_.-]+\.vocaflow$/.test(p.project) || !/^[a-zA-Z0-9_.-]+\.ustx$/.test(p.score))
    throw Error('Неизвестный шаблон');
  const [ar, sr] = await Promise.all([fetcher(new URL(p.project, root)), fetcher(new URL(p.score, root))]);
  if (!ar.ok || !sr.ok) throw Error('Шаблон недоступен. Откройте сохранённый .vocaflow или пустой проект.');
  const [project, score] = await Promise.all([ar.json(), sr.text()]);
  if (
    !project ||
    typeof project.inst !== 'string' ||
    typeof project.voc !== 'string' ||
    !project.analysis ||
    typeof score !== 'string'
  )
    throw Error('Шаблон не содержит обоих рендеров');
  return { project, score };
}
export function decodeBytes(base64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
  const raw = atob(base64),
    out = new Uint8Array(raw.length);
  for (let i = 0; i < out.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
export function audioBytes(uri) {
  if (typeof uri !== 'string' || uri.length > 100_000_000) throw Error('Некорректный аудиофайл');
  const m = uri.match(/^data:(audio\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!m) throw Error('Неверный формат аудио в проекте');
  return { mime: m[1], bytes: decodeBytes(m[2]) };
}
function ordered(x) {
  if (Array.isArray(x)) return x.map(ordered);
  if (x && typeof x === 'object') {
    const obj = Object.create(null);
    for (const k of Object.keys(x).sort()) if (x[k] !== undefined) obj[k] = ordered(x[k]);
    return obj;
  }
  return x;
}
export function scoreSignature(tracks) {
  const s = JSON.stringify(ordered(tracks.map((t) => ({ id: t.id, notes: t.notes, params: t.params }))));
  let a = 2166136261,
    b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b ^ s.charCodeAt(i), 0x85ebca6b);
  }
  return s.length + ':' + (a >>> 0).toString(16) + ':' + (b >>> 0).toString(16);
}
export function canReuseRender(ref, tracks) {
  return !!ref?.ready && ref.signature === scoreSignature(tracks);
}
// Plan a local re-render against the exact saved notation. No missing material is invented.
import { groups } from './score.mjs';
function intervals(gs) {
  return gs.map((g) => ({ g, start: g[0].start, end: Math.max(...g.map((n) => n.start + n.duration)) }));
}
// Notes contain only JSON data. Compare values directly, ignoring field order.
function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false;
  for (const k in a) if (Object.hasOwn(a, k) && !equal(a[k], b[k])) return false;
  for (const k in b) if (Object.hasOwn(b, k) && !Object.hasOwn(a, k) && b[k] !== undefined) return false;
  return true;
}
export function localPresetPlan(base, current) {
  const old = base.notes.filter((n) => !n.mute),
    next = current.notes.filter((n) => !n.mute);
  const full = !equal(base.params, current.params);
  const byId = new Map(old.map((n) => [n.id, n])),
    changed = new Set();
  for (const n of next) {
    if (full || !equal(byId.get(n.id), n)) changed.add(n.id);
    byId.delete(n.id);
  }
  for (const id of byId.keys()) changed.add(id);
  if (!changed.size) return { ranges: [], notes: [], changed: 0, full };
  const a = intervals(groups(old, undefined, base.params)),
    b = intervals(groups(next, undefined, current.params));
  // Sorted overlap components avoid repeated quadratic scans. Half-open edits
  // stay within phrase bounds — no padding over an untouched consonant.
  const sorted = [...a, ...b].sort((x, y) => x.start - y.start),
    selected = new Set(),
    ranges = [];
  for (let i = 0; i < sorted.length; ) {
    const start = sorted[i].start;
    let end = sorted[i].end,
      j = i,
      dirty = false;
    do {
      const x = sorted[j++];
      if (!dirty) dirty = x.g.some((n) => changed.has(n.id));
      end = Math.max(end, x.end);
    } while (j < sorted.length && sorted[j].start < end - 0.000001);
    if (dirty) {
      for (let k = i; k < j; k++) selected.add(sorted[k]);
      const prev = ranges.at(-1);
      if (prev && start <= prev.end + 0.000001) prev.end = end;
      else ranges.push({ start, end });
    }
    i = j;
  }
  return { ranges, notes: b.filter((x) => selected.has(x)).flatMap((x) => x.g), changed: changed.size, full };
}
export function splicePreset(base, patch, ranges, sr) {
  const length = Math.max(base.length, ...ranges.map((x) => Math.round(x.end * sr))),
    out = new Float32Array(length);
  out.set(base);
  const edge = Math.max(1, Math.floor(sr * 0.012));
  for (const r of ranges) {
    const a = Math.max(0, Math.round(r.start * sr)),
      b = Math.min(length, Math.round(r.end * sr)),
      fade = Math.min(edge, Math.floor((b - a) / 4));
    for (let i = a; i < b; i++) {
      const w = fade ? Math.min(1, (i - a) / fade, (b - 1 - i) / fade) : 1;
      out[i] = (base[i] || 0) * (1 - w) + (patch?.[i] || 0) * w;
    }
  }
  return out;
}
