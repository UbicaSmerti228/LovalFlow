import { packPhrase, groups, FRAME, SR, HOP, clamp } from './score.mjs';
import { neuralKey, phaseKey, SessionPool } from './performance.mjs';
export const metaURL = new URL('./models/', import.meta.url);
export async function json(name) {
  const r = await fetch(new URL(name, metaURL));
  if (!r.ok) throw Error(`Ресурс ${name}: HTTP ${r.status}`);
  return r.json();
}
const byteHash = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
let opfsPromise,
  diskBlocked = false;
async function modelDirectory() {
  if (opfsPromise) return opfsPromise;
  opfsPromise = (async () => {
    try {
      if (!navigator.storage?.getDirectory) return null;
      return await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('vocaflow-verified-models-v1', { create: true });
    } catch {
      return null;
    }
  })();
  return opfsPromise;
}
async function readVerified(dir, spec, progress) {
  if (!dir) return null;
  const fileName = spec.sha256 + '.onnx';
  try {
    const f = await (await dir.getFileHandle(fileName)).getFile();
    if (f.size !== spec.bytes) throw Error('size');
    progress?.(0.2);
    const bytes = new Uint8Array(await f.arrayBuffer());
    if ((await byteHash(bytes)) !== spec.sha256) throw Error('hash');
    progress?.(1);
    return bytes;
  } catch {
    try {
      await dir.removeEntry(fileName);
    } catch {}
    return null;
  }
}
async function persistVerified(dir, spec, bytes) {
  if (!dir) return 'unavailable';
  if (diskBlocked) return 'quota';
  const fileName = spec.sha256 + '.onnx';
  let w = null,
    handle = null;
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (
      estimate?.quota &&
      estimate?.usage !== undefined &&
      estimate.quota - estimate.usage < bytes.byteLength * 1.05 + 8 * 1024 * 1024
    ) {
      diskBlocked = true;
      return 'quota';
    }
    const f = await dir.getFileHandle(fileName, { create: true });
    // Dedicated workers support the OPFS synchronous handle even where
    // createWritable() is not exposed. Chunk writes keep peak memory bounded.
    if (typeof f.createSyncAccessHandle === 'function') {
      handle = await f.createSyncAccessHandle();
      handle.truncate(0);
      let at = 0;
      while (at < bytes.length) {
        const count = handle.write(bytes.subarray(at, Math.min(bytes.length, at + 8 * 1024 * 1024)), { at });
        if (!(count > 0)) throw Error('short OPFS write');
        at += count;
      }
      handle.flush();
      if (handle.getSize() !== bytes.length) throw Error('OPFS size mismatch');
      handle.close();
      handle = null;
    } else if (typeof f.createWritable === 'function') {
      w = await f.createWritable();
      await w.write(bytes);
      await w.close();
      w = null;
    } else return 'unavailable';
    return 'saved';
  } catch (e) {
    if (e?.name === 'QuotaExceededError') diskBlocked = true;
    try {
      handle?.close();
    } catch {}
    try {
      await w?.abort();
    } catch {}
    try {
      await dir.removeEntry(fileName);
    } catch {}
    return e?.name || 'failed';
  }
}

export async function loadModel(name, manifest, progress, bankFile = null, fetcher = fetch, onStorage = () => {}) {
  const spec = manifest[name],
    dir = await modelDirectory();
  const verified = await readVerified(dir, spec, progress);
  if (verified) {
    onStorage(name, 'binary cache');
    return verified;
  }
  let storage = null;
  try {
    storage = typeof caches !== 'undefined' ? await caches.open('vocaflow-chiaki-v183-range-v1') : null;
  } catch {}
  const cacheURL = new URL('cache-' + spec.sha256 + '.deflate', metaURL);
  let body = null,
    cached = false,
    remote = false;
  try {
    const r = await storage?.match(cacheURL);
    if (r) {
      body = r.body;
      cached = true;
    }
  } catch {}
  if (!body && bankFile) {
    if (bankFile.size !== spec.zipBytes)
      throw Error('Нужен оригинальный Chiaki.zip именно версии 1.8.3 (451352979 байт).');
    body = bankFile.slice(spec.start, spec.end + 1).stream();
  }
  if (!body) {
    let r;
    try {
      r = await fetcher(spec.url, {
        headers: { Range: `bytes=${spec.start}-${spec.end}` },
        cache: 'no-store',
        credentials: 'omit'
      });
    } catch {
      throw Error(
        'Нет доступа к официальному банку. Скачайте Chiaki.zip по ссылке в студии и выберите его вручную.'
      );
    }
    if (r.status !== 206) {
      try {
        await r.body?.cancel();
      } catch {}
      throw Error(
        `Официальный сервер не поддержал частичную загрузку (HTTP ${r.status}). Выберите Chiaki.zip вручную.`
      );
    }
    const cr = r.headers.get('Content-Range');
    if (cr && cr !== `bytes ${spec.start}-${spec.end}/${spec.zipBytes}`)
      throw Error('Официальный файл изменился. Нужна точно указанная версия банка.');
    body = r.body;
    remote = true;
  }
  if (!body) throw Error('Пустой поток модели');
  let read = 0,
    reported = -1;
  const tracker = new TransformStream({
    transform(chunk, controller) {
      read += chunk.byteLength;
      const percent = Math.min(95, Math.floor((read / spec.compressed) * 95));
      if (percent !== reported) {
        reported = percent;
        progress?.(percent / 100);
      }
      controller.enqueue(chunk);
    }
  });
  // The local file already provides random access. Avoid duplicating a large
  // ZIP range in the Cache API if OPFS can store the verified weights.
  const [readable, forCache] = remote && storage ? body.tee() : [body, null];
  const saveCompressed = async (stream) => {
    try {
      await storage.put(
        cacheURL,
        new Response(stream, { headers: { 'Content-Type': 'application/octet-stream' } })
      );
      return true;
    } catch {
      return false;
    }
  };
  const cacheTask = forCache ? saveCompressed(forCache) : null;
  try {
    const bytes = new Uint8Array(spec.bytes);
    const reader = readable.pipeThrough(tracker).pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    let filled = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (filled + value.length > bytes.length) {
        reader.cancel().catch(() => {});
        throw Error('Превышен размер модели');
      }
      bytes.set(value, filled);
      filled += value.length;
    }
    if (read !== spec.compressed || filled !== spec.bytes) throw Error('Повреждённая модель: неверный размер');
    if ((await byteHash(bytes)) !== spec.sha256) throw Error('Контрольная сумма модели не совпадает.');
    const persisted = await persistVerified(dir, spec, bytes);
    await cacheTask;
    if (persisted === 'saved') {
      if (remote || cached)
        try {
          await storage?.delete(cacheURL);
        } catch {}
    } else if (!remote && !cached && storage) {
      await saveCompressed(bankFile.slice(spec.start, spec.end + 1).stream());
    }
    onStorage(name, (cached ? 'compressed cache' : remote ? 'network' : 'ZIP') + ' / ' + persisted);
    progress?.(1);
    return bytes;
  } catch (err) {
    await cacheTask;
    try {
      await storage?.delete(cacheURL);
    } catch {}
    throw Error(name + ': ' + err.message);
  }
}
const int = (ort, x, s) => new ort.Tensor('int64', BigInt64Array.from(x, BigInt), s);
const fl = (ort, x, s) => new ort.Tensor('float32', x instanceof Float32Array ? x : Float32Array.from(x), s);
const spk = (ort, emb, n) => {
  const a = new Float32Array(n * 384);
  for (let i = 0; i < n; i++) a.set(emb, i * 384);
  return fl(ort, a, [1, n, 384]);
};
const dispose = (o) => Object.values(o || {}).forEach((t) => t.dispose?.());
export function acousticFeeds(ort, packed, emb, steps) {
  const n = packed.n;
  return {
    tokens: int(ort, packed.ids, [1, packed.ids.length]),
    languages: int(ort, packed.lang, [1, packed.lang.length]),
    durations: int(ort, packed.dur, [1, packed.dur.length]),
    f0: fl(ort, packed.f0, [1, n]),
    tension: fl(ort, packed.tension, [1, n]),
    breathiness: fl(ort, packed.breathiness, [1, n]),
    gender: fl(ort, packed.gender, [1, n]),
    velocity: fl(ort, packed.velocity, [1, n]),
    spk_embed: spk(ort, emb, n),
    depth: fl(ort, [0.3], []),
    steps: int(ort, [steps], [])
  };
}
export function prepare(notes, p, types, tokenMap, predicted, timingOnly = false) {
  const packed = packPhrase(notes, p, types, tokenMap, predicted, timingOnly);
  packed.ids = packed.phones.map((x) => tokenMap[x]);
  return packed;
}
export function postprocess(y, p) {
  const start = p.head * HOP,
    length = Math.max(0, y.length - (p.head + p.tail) * HOP);
  const data = new Float32Array(length);
  // Calculate interpolation once per frame. HOP is a power of two.
  for (let offset = 0, i = p.head; offset < length; offset += HOP, i++) {
    const a = p.amp[i] || 0,
      b = p.amp[i + 1] || 0,
      stop = Math.min(length - offset, HOP);
    if (!a && !b) continue;
    const delta = (b - a) / HOP;
    for (let j = 0; j < stop; j++) {
      const sample = y[start + offset + j];
      data[offset + j] = Number.isFinite(sample) ? sample * (a + delta * j) : 0;
    }
  }
  const fade = Math.min(220, Math.floor(length / 2));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    data[i] *= g;
    data[length - 1 - i] *= g;
  }
  return data;
}
export function merge(rendered, notes) {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.start + n.duration);
  const out = new Float32Array(Math.max(1, Math.ceil(end * SR)) + 512);
  let peak = 0,
    last = 0;
  for (const { start, samples } of rendered) {
    const at = Math.round(start * SR),
      len = Math.min(out.length - at, samples.length);
    if (at >= last) out.set(len === samples.length ? samples : samples.subarray(0, len), at);
    else for (let j = 0; j < len; j++) out[at + j] += samples[j];
    last = Math.max(last, at + len);
  }
  // Measure the final mix (overlaps can cancel), skipping trailing silence.
  for (let i = 0; i < last; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.98) {
    const scale = 0.98 / peak;
    for (let i = 0; i < last; i++) out[i] *= scale;
  }
  return out;
}
export const cacheKey = (notes, p) =>
  JSON.stringify([
    notes.map(({ id, start, word, line, label, ...n }) => ({
      ...n,
      start: Number((start - notes[0].start).toFixed(5))
    })),
    p
  ]);
export async function synthesize({
  ort,
  notes,
  params,
  tracks = null,
  types,
  tokenMap,
  emb,
  varianceEmb,
  durEmb,
  manifest,
  progress,
  modelLoader = loadModel,
  cache = new Map(),
  timingCache = new Map(),
  rawCache = new Map(),
  stageCache = new Map(),
  sessionPool = new SessionPool(false),
  onTiming = () => {},
  metrics = {}
}) {
  const wall = performance.now();
  metrics.phases = [];
  metrics.exact = 0;
  metrics.raw = 0;
  metrics.neural = 0;
  metrics.modelRuns = 0;
  const multi = Array.isArray(tracks),
    parts = (multi ? tracks : [{ id: 'single', notes, params }])
      .map((t) => ({ ...t, notes: t.notes.filter((n) => !n.mute) }))
      .filter((t) => t.notes.length);
  if (!parts.length) throw Error('Нет звучащих нот');
  const pending = [],
    results = new Map();
  function reportTiming(g, timing) {
    if (timing) g.forEach((note, i) => onTiming(note.id, timing[i]));
  }
  for (const t of parts) {
    if (t.notes.some((n) => !(n.duration > 0) || n.start < 0 || !Number.isFinite(n.midi)))
      throw Error('Неверные параметры нот');
    const gs = groups(t.notes, undefined, t.params),
      out = [];
    results.set(t.id, out);
    for (const g of gs) {
      const key = cacheKey(g, t.params);
      if (cache.has(key)) {
        out.push({ start: g[0].start, samples: cache.get(key) });
        reportTiming(g, timingCache.get(key));
        metrics.exact++;
        continue;
      }
      const rawKey = neuralKey(g, t.params),
        raw = rawCache.get(rawKey);
      if (raw) {
        const p = prepare(g, t.params, types, tokenMap);
        const samples = postprocess(raw.wave, p);
        cache.set(key, samples);
        timingCache.set(key, raw.timing);
        reportTiming(g, raw.timing);
        out.push({ start: g[0].start, samples });
        metrics.raw++;
        continue;
      }
      pending.push({
        g,
        key,
        rawKey,
        track: t.id,
        params: t.params,
        packed: prepare(g, t.params, types, tokenMap, null, true)
      });
      metrics.neural++;
    }
  }
  if (pending.length) {
    // Each phase has a separate cache of its exact input tensors. When every phrase
    // hits, do not load or initialize the corresponding ONNX model at all.
    async function phase(modelName, caption, from, to, keyOf, apply, compute) {
      const t0 = performance.now(),
        miss = [];
      const lastUse = new Map(),
        memo = modelName === 'vocoder' ? new Map() : stageCache;
      let hits = 0;
      for (const q of pending) {
        const key = keyOf(q),
          cached = memo.get(key);
        if (cached !== undefined) {
          apply(q, cached);
          hits++;
        } else miss.push({ q, key });
      }
      if (memo !== stageCache) miss.forEach(({ key }, i) => lastUse.set(key, i));
      if (!miss.length) {
        progress(caption + ' · кеш', to);
        metrics.phases.push({
          model: modelName,
          hits,
          run: 0,
          load: 0,
          create: 0,
          ms: Math.round(performance.now() - t0)
        });
        return;
      }
      progress('Загрузка: ' + caption, from);
      let load = 0,
        create = 0,
        run = 0;
      const acquired = await sessionPool.acquire(modelName, async () => {
        const t = performance.now();
        let model = await modelLoader(modelName, manifest, (p) =>
          progress('Загрузка: ' + caption, from + (to - from) * 0.55 * p)
        );
        load = performance.now() - t;
        const begin = performance.now();
        const s = await ort.InferenceSession.create(model, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all'
        });
        model = null;
        create = performance.now() - begin;
        return s;
      });
      const { session, retained, reused } = acquired;
      const started = performance.now();
      let failed = false;
      try {
        for (let i = 0; i < miss.length; i++) {
          const { q, key } = miss[i];
          let value = memo.get(key);
          if (value === undefined) {
            value = await compute(session, q);
            metrics.modelRuns++;
            if (memo === stageCache || lastUse.get(key) > i) memo.set(key, value);
          } else hits++;
          apply(q, value);
          if (lastUse.get(key) === i) memo.delete(key);
          progress(
            `${caption}: ${i + 1}/${miss.length}`,
            from + (to - from) * (0.55 + (0.45 * (i + 1)) / miss.length)
          );
        }
      } catch (e) {
        failed = true;
        throw e;
      } finally {
        run = performance.now() - started;
        if (failed) await sessionPool.discard(modelName, session);
        else if (!retained) await session.release();
        metrics.phases.push({
          model: modelName,
          hits,
          reused,
          load: Math.round(load),
          create: Math.round(create),
          run: Math.round(run),
          ms: Math.round(performance.now() - t0)
        });
      }
    }
    await phase(
      'linguistic-dur',
      'Лингвистика',
      0,
      0.12,
      (q) => {
        const p = q.packed;
        return (q.ldKey = phaseKey(
          'ld',
          p.ids,
          p.lang,
          p.segments.map((x) => x.count),
          p.segments.map((x) => x.frames)
        ));
      },
      (q, v) => {
        q.enc = v.enc;
        q.mask = v.mask;
      },
      async (s, q) => {
        const p = q.packed,
          k = p.ids.length,
          segments = p.segments;
        const f = {
          tokens: int(ort, p.ids, [1, k]),
          languages: int(ort, p.lang, [1, k]),
          word_div: int(
            ort,
            segments.map((x) => x.count),
            [1, segments.length]
          ),
          word_dur: int(
            ort,
            segments.map((x) => x.frames),
            [1, segments.length]
          )
        };
        const out = await s.run(f);
        const v = { enc: new Float32Array(out.encoder_out.data), mask: new Uint8Array(out.x_masks.data) };
        dispose(f);
        dispose(out);
        return v;
      }
    );
    await phase(
      'dur',
      'Длительности фонем',
      0.12,
      0.22,
      (q) =>
        phaseKey(
          'dur',
          q.ldKey,
          q.packed.segments.map((x) => x.midi)
        ),
      (q, v) => {
        q.packed = prepare(q.g, q.params, types, tokenMap, v);
        let at = 0;
        const byId = new Map();
        for (const seg of q.packed.segments) {
          if (seg.note) byId.set(seg.note, q.packed.dur.slice(at, at + seg.count));
          at += seg.count;
        }
        q.timing = q.g.map((n) => byId.get(n.id));
        timingCache.set(q.key, q.timing);
        reportTiming(q.g, q.timing);
        q.enc = null;
        q.mask = null;
      },
      async (s, q) => {
        const p = q.packed,
          k = p.ids.length;
        const mid = p.segments.flatMap((x) => Array(x.count).fill(x.midi));
        const f = {
          encoder_out: fl(ort, q.enc, [1, k, 384]),
          x_masks: new ort.Tensor('bool', q.mask, [1, k]),
          ph_midi: int(ort, mid, [1, k]),
          spk_embed: spk(ort, durEmb, k)
        };
        const out = await s.run(f);
        const v = new Float32Array(out.ph_dur_pred.data);
        dispose(f);
        dispose(out);
        return v;
      }
    );
    await phase(
      'linguistic-variance',
      'Фонетический контекст',
      0.22,
      0.34,
      (q) => {
        const p = q.packed;
        return (q.lvKey = phaseKey('lv', p.ids, p.lang, p.dur));
      },
      (q, v) => (q.enc = v),
      async (s, q) => {
        const p = q.packed,
          k = p.ids.length;
        const f = {
          tokens: int(ort, p.ids, [1, k]),
          languages: int(ort, p.lang, [1, k]),
          ph_dur: int(ort, p.dur, [1, k])
        };
        const out = await s.run(f);
        const v = new Float32Array(out.encoder_out.data);
        dispose(f);
        dispose(out);
        return v;
      }
    );
    await phase(
      'variance',
      'Выразительность',
      0.34,
      0.49,
      (q) => phaseKey('var', q.lvKey, q.packed.f0),
      (q, v) => {
        const p = q.packed;
        for (let i = 0; i < p.n; i++) {
          p.breathiness[i] = clamp(v.breath[i] + 12 * p.breathiness[i], -96, 0);
          p.tension[i] = clamp(v.tension[i] + 5 * p.tension[i], -10, 10);
        }
        q.enc = null;
      },
      async (s, q) => {
        const p = q.packed,
          k = p.ids.length,
          n = p.n;
        const pitch = Float32Array.from(p.f0, (f) => (f > 0 ? 69 + 12 * Math.log2(f / 440) : 0));
        const f = {
          encoder_out: fl(ort, q.enc, [1, k, 384]),
          ph_dur: int(ort, p.dur, [1, k]),
          pitch: fl(ort, pitch, [1, n]),
          breathiness: fl(ort, new Float32Array(n), [1, n]),
          tension: fl(ort, new Float32Array(n), [1, n]),
          retake: new ort.Tensor('bool', new Uint8Array(n * 2).fill(1), [1, n, 2]),
          spk_embed: spk(ort, varianceEmb, n),
          steps: int(ort, [10], [])
        };
        const out = await s.run(f);
        const v = {
          breath: new Float32Array(out.breathiness_pred.data),
          tension: new Float32Array(out.tension_pred.data)
        };
        dispose(f);
        dispose(out);
        return v;
      }
    );
    await phase(
      'acoustic',
      'Акустическая модель',
      0.49,
      0.79,
      (q) => {
        const p = q.packed;
        return (q.acKey = phaseKey(
          'ac',
          q.lvKey,
          p.f0,
          p.tension,
          p.breathiness,
          p.gender,
          p.velocity,
          Math.max(3, Math.min(16, Number(q.params.steps) || 6))
        ));
      },
      (q, v) => (q.mel = v),
      async (s, q) => {
        const inputs = acousticFeeds(ort, q.packed, emb, Math.max(3, Math.min(16, Number(q.params.steps) || 6)));
        const outputs = await s.run(inputs);
        const v = new Float32Array(outputs.mel.data);
        dispose(inputs);
        dispose(outputs);
        return v;
      }
    );
    await phase(
      'vocoder',
      'Вокодер',
      0.79,
      1,
      (q) => phaseKey('voc', q.acKey),
      (q, wave) => {
        const p = q.packed,
          samples = postprocess(wave, p);
        if (!samples.some((x) => Math.abs(x) > 0.0001) && p.amp.some((x) => x > 0.001))
          throw Error('Модель вернула тишину');
        rawCache.set(q.rawKey, { wave, timing: q.timing });
        cache.set(q.key, samples);
        results.get(q.track).push({ start: q.g[0].start, samples });
        q.mel = null;
      },
      async (s, q) => {
        const p = q.packed,
          feeds = { mel: fl(ort, q.mel, [1, p.n, 128]), f0: fl(ort, p.f0, [1, p.n]) };
        const out = await s.run(feeds),
          wave = new Float32Array(out.waveform.data);
        dispose(feeds);
        dispose(out);
        return wave;
      }
    );
    while (cache.size > 96) {
      const k = cache.keys().next().value;
      cache.delete(k);
      timingCache.delete(k);
    }
    while (timingCache.size > 96) timingCache.delete(timingCache.keys().next().value);
  }
  progress('Готово', 1);
  metrics.ms = Math.round(performance.now() - wall);
  metrics.cacheBytes = (cache.bytes || 0) + (rawCache.bytes || 0) + (stageCache.bytes || 0);
  return multi
    ? parts.map((t) => ({ id: t.id, audio: merge(results.get(t.id), t.notes) }))
    : merge(results.get('single'), parts[0].notes);
}
