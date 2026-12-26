import { accentOf, isVowel } from './accent.mjs';
import { curveAt, manualFrames } from './editing.mjs';
import { takeProfile, takePitch, takeDurationWeights, automate } from './arrangement.mjs';
// VocaFlow: deterministic phonetic and harmonic score planner. No external song data.
export const SR = 44100,
  HOP = 512,
  FRAME = HOP / SR;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const freq = (m) => 440 * 2 ** ((m - 69) / 12);
export const name = (m) =>
  ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][((Math.round(m) % 12) + 12) % 12] +
  (Math.floor(Math.round(m) / 12) - 1);
const SOFT = 'еёиюяь';
const ruC = {
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  ж: 'zh',
  з: 'z',
  й: 'j',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'ch',
  ш: 'sh',
  щ: 'shj'
};
const ruV = { а: 'a', е: 'e', ё: 'o', и: 'i', о: 'o', у: 'u', ы: 'y', э: 'e', ю: 'u', я: 'a' };
const rv = (p) => 'ru/' + p;
const pcNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const voiced = {
  b: 'p',
  v: 'f',
  g: 'k',
  d: 't',
  z: 's',
  zh: 'sh',
  bj: 'pj',
  vj: 'fj',
  gj: 'kj',
  dj: 'tj',
  zj: 'sj',
  zhj: 'shj'
};
// Tokenize a word around vowel nuclei, preserving all consonants and explicit stress marks.
function splitPhones(phones, vowelIndices, labels, stresses) {
  if (!vowelIndices.length) return [{ label: labels.join('') || '·', phones: phones.slice(), stress: false }];
  let start = 0;
  return vowelIndices.map((v, i) => {
    const end = i + 1 === vowelIndices.length ? phones.length : Math.max(v + 1, vowelIndices[i + 1] - 1);
    const t = { label: labels[i] || '·', phones: phones.slice(start, end), stress: !!stresses[i] };
    start = end;
    return t;
  });
}
const unvoiced = Object.fromEntries(Object.entries(voiced).map(([v, u]) => [u, v]));
// Palatalisation, consonant clusters and final devoicing are applied before
// syllabification. Keep the written lyric, even when a sound is elided.
const onsets = new Set(
  'бр бл вр вл гр гл др дл жм зн зв зл кл кр кв пл пр ск сл см сн сп ст св сф сх тр тв фр хр чт шк шт шл стр скр спр ств вз вст зд взг'.split(
    ' '
  )
);
function syllableCuts(word, vowels) {
  const cuts = [0];
  for (let i = 1; i < vowels.length; i++) {
    const prev = vowels[i - 1] + 1,
      end = vowels[i];
    let at = end;
    if (end > prev) {
      at = end - 1;
      if ('ьъ'.includes(word[at]) && at > prev) at--;
      for (let j = Math.max(prev, end - 3); j < at; j++)
        if (onsets.has(word.slice(j, end))) {
          at = j;
          break;
        }
    }
    cuts.push(at);
  }
  return cuts;
}
export function russian(raw) {
  const { word, pos } = accentOf(raw);
  const letters = word.split(''),
    vowels = [];
  for (let i = 0; i < letters.length; i++) if (isVowel(letters[i])) vowels.push(i);
  const cuts = syllableCuts(word, vowels);
  const syllables = cuts.map((start, i) => ({
    label: word.slice(start, cuts[i + 1]),
    stress: vowels[i] === pos,
    phones: []
  }));
  // Common lexical exceptions. Each sound retains its source character index.
  const spoken = word
    .replace(/^сегодня/, 'севодня')
    .replace(/^(что|чтоб|чтобы|конечно|скучно)$/u, (s) => s.replace('ч', 'ш'))
    .replace(/^(?!.*(?:много|строго|дорого|убого|полого|отлого|ого-го)$|(?:л?ого)$)(.*[ое])го$/u, '$1во')
    .replace(/^здравств/, 'здра_ств')
    .replace(/^сч(?=аст|[её]т|ит)/, 'щ_')
    .replace(/солнц/g, 'со_нц')
    .replace(/сердц/g, 'сер_ц')
    .replace(/чувств/g, 'чу_ств')
    .replace(/стн/g, 'с_н')
    .replace(/здн/g, 'з_н')
    .replace(/т(ь?)ся$/, (_, soft) => '_'.repeat(1 + soft.length) + 'ца');
  const sounds = [];
  let syllable = 0;
  for (let i = 0; i < spoken.length; i++) {
    if (cuts[syllable + 1] === i) syllable++;
    const c = spoken[i],
      prev = spoken[i - 1],
      next = spoken[i + 1];
    if (isVowel(c)) {
      if ('еёюя'.includes(c) && (!prev || isVowel(prev) || 'ъь'.includes(prev))) sounds.push({ p: 'j', syllable });
      let p = ruV[c];
      if (i !== pos) {
        if ('оа'.includes(c)) p = 'A';
        if ('ея'.includes(c)) p = 'E';
      }
      if ('жшц'.includes(prev) && c === 'и') p = 'y';
      sounds.push({ p, syllable });
    } else if (ruC[c]) {
      let p = ruC[c];
      if (next && SOFT.includes(next) && !'жшцчщй'.includes(c)) p += 'j';
      sounds.push({ p, syllable });
    }
  }
  for (let i = sounds.length - 1; i >= 0; i--) {
    const s = sounds[i],
      after = sounds[i + 1]?.p;
    if (
      voiced[s.p] &&
      ((!after && vowels.length) || unvoiced[after] || ['h', 'hj', 'c', 'ch', 'shj'].includes(after))
    )
      s.p = voiced[s.p];
    else if (unvoiced[s.p] && voiced[after] && !['v', 'vj'].includes(after)) s.p = unvoiced[s.p];
  }
  for (const s of sounds) syllables[s.syllable].phones.push(rv(s.p));
  return syllables;
}
function joinPreposition(u, next) {
  const ending = u.phones.at(-1)?.slice(3),
    onset = next.phones[0]?.slice(3);
  if (u.lang === 'ru' && ending && onset) {
    if (voiced[ending] && (unvoiced[onset] || ['c', 'ch', 'h', 'shj'].includes(onset)))
      u.phones[u.phones.length - 1] = rv(voiced[ending]);
    else if (unvoiced[ending] && voiced[onset] && !['v', 'vj'].includes(onset))
      u.phones[u.phones.length - 1] = rv(unvoiced[ending]);
  }
  next.phones = [...u.phones, ...next.phones];
  next.label = u.label + ' ' + next.label;
}
const enV = new Set([
  'AH',
  'AA',
  'AX',
  'AE',
  'AW',
  'AY',
  'EH',
  'IH',
  'ER',
  'EY',
  'IY',
  'AO',
  'OW',
  'OY',
  'UH',
  'UW'
]);
const enMap = { AXR: 'er', EL: 'l', EM: 'm', EN: 'n', NX: 'n', WH: 'w', HH: 'hh', Q: 'cl' };
export function english(word, dict) {
  const w = word.toLowerCase().replace(/’/g, "'");
  const list = dict[w];
  if (!list)
    throw Error(`Нет произношения «${word}» в словаре. Введите фонемы вручную в [en/...] или измените слово.`);
  let phones = [],
    nuc = [],
    stress = [];
  for (const item of list) {
    const sym = item.replace(/[012]/g, ''),
      p = enMap[sym] || sym.toLowerCase();
    if (enV.has(sym)) {
      nuc.push(phones.length);
      stress.push(/[12]/.test(item));
    }
    phones.push(['cl', 'hh'].includes(p) ? p : `en/${p}`);
  }
  const labels = nuc.map((_, i) => (i === 0 ? word : '↳'));
  return splitPhones(phones, nuc, labels.length ? labels : [word], stress);
}
export function japanese(word, dict) {
  let out = [],
    w = word
      .toLowerCase()
      .replace(/こんにちは/g, 'こんにちわ')
      .replace(/こんばんは/g, 'こんばんわ');
  while (w) {
    if (w[0] === 'ー' && out.length) {
      const p = out
        .at(-1)
        .phones.filter((x) => /^ja\/[aiueo]$/.test(x))
        .at(-1);
      if (p) out.push({ label: 'ー', phones: [p], stress: false });
      w = w.slice(1);
      continue;
    }
    let found = false;
    for (let n = Math.min(5, w.length); n >= 1; n--) {
      const a = w.slice(0, n),
        p = dict[a];
      if (p) {
        out.push({ label: a, phones: p.slice(), stress: !out.length });
        w = w.slice(n);
        found = true;
        break;
      }
    }
    if (!found)
      throw Error(`Нет чтения «${w[0]}». Для японского введите кану или ромадзи, кандзи пока не поддерживаются.`);
  }
  return out;
}
// Spell unpronounceable all-cap initials letter by letter. A project
// dictionary entry always wins. Never expand substrings or phoneme blocks.
const initials = Object.fromEntries(
  Array.from('БВГДЖЗЙКЛМНПРСТФХЦЧШЩ').map((c, i) => [
    c,
    'бэ вэ гэ дэ жэ зэ йот ка эль эм эн пэ эр эс тэ эф ха цэ че ша ща'.split(' ')[i]
  ])
);
const ruDigits = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const enDigits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export function textUnits(text, lang, data) {
  text = text.normalize('NFC').replace(/\[[^\]]+\]|[а-яёА-ЯЁ\u0301]+|[0-9]+/g, (x) => {
    if (x.startsWith('[') || Object.hasOwn(data.custom || {}, x.toLowerCase())) return x;
    if (x.length >= 2 && /^[А-Я]+$/.test(x) && [...x].every((c) => initials[c]))
      return [...x].map((c) => initials[c]).join(' ');
    if (/^\d/.test(x)) return Array.from(x, (d) => (lang === 'en' ? enDigits : ruDigits)[Number(d)]).join(' ');
    return x;
  });
  const events =
    text.match(
      /\[[^\]]+\]|[а-яёА-ЯЁ\u0301]+|[a-zA-Z]+(?:['’][a-zA-Z]+)*|[\u3040-\u30ff\u3400-\u9fff]+|[0-9]+|[.!?;,:\n]+/g
    ) || [];
  let units = [],
    line = 0,
    word = 0;
  for (let i = 0; i < events.length; i++) {
    const x = events[i];
    if (/^[.!?;,:\n]+$/.test(x)) {
      if (units.length) {
        units.at(-1).pause = Math.max(units.at(-1).pause || 0, /[.!?\n]/.test(x) ? 1 : 0.5);
        if (/[.!?\n]/.test(x)) line++;
      }
      continue;
    }
    let p;
    const lng = lang === 'auto' ? (/[а-яё]/i.test(x) ? 'ru' : /[\u3040-\u9fff]/.test(x) ? 'ja' : 'en') : lang;
    const customKey = x.toLowerCase();
    if (data.custom && Object.hasOwn(data.custom, customKey)) {
      const phones = data.custom[customKey].slice(),
        vowels = phones.map((p, i) => (data.types?.[p] === 'vowel' ? i : -1)).filter((i) => i >= 0);
      p = splitPhones(
        phones,
        vowels,
        vowels.map((_, i) => (i ? '↳' : x)),
        vowels.map((_, i) => i === 0)
      );
    } else if (x.startsWith('[')) {
      const phones = x
        .slice(1, -1)
        .trim()
        .split(/\s+/)
        .map((q) => (q.includes('/') || ['SP', 'AP', 'cl', 'vf', 'hh', 'wh'].includes(q) ? q : `${lng}/${q}`));
      p = [{ label: x, phones, stress: true }];
    } else if (lng === 'ru') p = /^[а-яё\u0301]+$/i.test(x) ? russian(x) : [];
    else if (lng === 'ja') p = japanese(x, data.ja);
    else p = english(x, data.cmu);
    if (!p.length || p.every((q) => !q.phones.length))
      throw Error(`Не удалось разобрать «${x}». Укажите произношение вручную.`);
    for (const q of p) {
      if (q.phones.length) units.push({ ...q, word: word, line, lang: lng, pause: 0 });
    }
    word++;
  }
  if (!units.length) throw Error('Введите текст песни.');
  for (let i = 0; i < units.length - 1; i++) {
    const u = units[i],
      next = units[i + 1];
    if (u.lang === next.lang && !u.pause && u.phones.every((x) => data.types?.[x] !== 'vowel') && data.types) {
      joinPreposition(u, next);
      units.splice(i--, 1);
    }
  }
  return units;
}
export const presets = {
  soft: { tension: -0.25, breath: 0.25, vibrato: 0.32, smooth: 0.72, complexity: 0.25, energy: 0.35 },
  opening: { tension: 0.3, breath: -0.08, vibrato: 0.28, smooth: 0.5, complexity: 0.65, energy: 0.8 },
  electronic: { tension: 0.12, breath: -0.3, vibrato: 0.06, smooth: 0.23, complexity: 0.5, energy: 0.66 },
  hyperpop: { tension: 0.35, breath: 0.04, vibrato: 0.14, smooth: 0.3, complexity: 0.8, energy: 0.85 },
  dark: { tension: -0.18, breath: 0.13, vibrato: 0.19, smooth: 0.72, complexity: 0.3, energy: 0.42 },
  ballad: { tension: 0.05, breath: 0.2, vibrato: 0.48, smooth: 0.85, complexity: 0.42, energy: 0.48 },
  fast: { tension: 0.18, breath: -0.2, vibrato: 0.07, smooth: 0.4, complexity: 0.35, energy: 0.78 },
  classic: { tension: 0.15, breath: -0.08, vibrato: 0.24, smooth: 0.48, complexity: 0.52, energy: 0.61 }
};
export const defaults = { ...presets.classic, speed: 1, rangeLow: 52, rangeHigh: 76, gain: 1, steps: 6 };
function parseKey(key) {
  const a = (typeof key === 'string' ? key : key?.name || 'C major').match(/^([A-G][♯#b]?)(?:\s*(minor|major|m))?/);
  if (!a) return { root: 0, minor: false };
  let n = a[1].replace('#', '♯');
  const flat = { Db: 'C♯', Eb: 'D♯', Gb: 'F♯', Ab: 'G♯', Bb: 'A♯' };
  return { root: Math.max(0, pcNames.indexOf(flat[n] || n)), minor: a[2] === 'minor' || a[2] === 'm' };
}
const scaleOf = ({ root, minor }) =>
  (minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map((x) => (x + root) % 12);
function harmonyAt(t, analysis, key) {
  const chord = analysis?.harmony?.find((h) => t >= h.start && t < h.end)?.name;
  const k = chord ? parseKey(chord) : key;
  return [k.root, (k.root + (k.minor ? 3 : 4)) % 12, (k.root + 7) % 12];
}
function nearestBeat(t, beats, period) {
  if (!beats?.length) return Math.round(t / period) * period;
  let best = t,
    d = Infinity;
  for (const b of beats) {
    if (Math.abs(b - t) < d) {
      d = Math.abs(b - t);
      best = b;
    }
  }
  return d < period * 0.3 ? best : t;
}
export function plan(units, opts = {}) {
  const p = { ...defaults, ...opts },
    a = opts.analysis,
    key = parseKey(opts.key || a?.key),
    scale = scaleOf(key);
  const bpm = clamp(Number(opts.bpm) || a?.tempo || 120, 50, 220),
    beat = 60 / bpm,
    step = beat / 2,
    tempo = beat / (p.speed || 1);
  let cursor = Math.max(0, Number(opts.start) || 0),
    notes = [];
  const first = cursor;
  for (let i = 0; i < units.length; i++) {
    const u = units[i],
      next = units[i + 1],
      endWord = !next || next.word !== u.word,
      phraseEnd = !next || next.line !== u.line;
    const duration = tempo * (phraseEnd ? 1.5 : u.stress ? 1 : endWord ? 0.75 : 0.5);
    let d = Math.max(0.16, Math.round(duration / step) * step);
    if (p.energy > 0.7 && !phraseEnd) d *= 0.78;
    if (u.phones.length > 4) d = Math.max(d, 0.23);
    const inner = i > 0 && u.word === units[i - 1].word && u.word != null && !units[i - 1].pause;
    const t =
      i === 0 || (u.stress && endWord && (!inner || a?.beats?.length))
        ? nearestBeat(cursor, a?.beats, beat)
        : cursor;
    const start = Math.max(cursor, t);
    if (inner && start > cursor) notes[i - 1].duration = Number((start - notes[i - 1].start).toFixed(5));
    notes.push({
      ...u,
      id: `n${i}`,
      start: Number(start.toFixed(5)),
      duration: Number(d.toFixed(5)),
      midi: 60,
      gain: 1,
      expression: {}
    });
    cursor = start + d + (u.pause ? u.pause * beat : 0);
  }
  if (Number.isFinite(opts.maxDuration) && cursor > opts.maxDuration + 0.1)
    throw Error(
      'Текст не помещается в инструментал: увеличьте скорость, уменьшите текст или отключите ограничение.'
    );
  const seed = Number(opts.variant) || 0,
    center = (p.rangeLow + p.rangeHigh) / 2;
  const low = Math.max(36, Math.ceil(p.rangeLow)),
    high = Math.min(88, Math.floor(p.rangeHigh));
  const all = [],
    diatonic = [];
  for (let m = low; m <= high; m++) {
    all.push(m);
    if (scale.includes(m % 12)) diatonic.push(m);
  }
  if (!diatonic.length) throw Error('Расширьте диапазон голоса для этой тональности.');
  // Keep only the best 12 paths. Reuse typed scratch space and preserve tie order.
  let beam = [{ score: 0, m: null, prev: null }];
  const bestScores = new Float64Array(12),
    pitch = new Uint8Array(12),
    parent = new Uint8Array(12);
  const bonus = new Float64Array(89),
    scaleBonus = new Int8Array(89),
    distance = new Float64Array(89);
  const finalBonus = new Uint8Array(89),
    variation = new Float64Array(89);
  for (const m of all) scaleBonus[m] = scale.includes(m % 12) ? 1 : -3;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i],
      strong = n.stress || !i || notes[i - 1].line !== n.line,
      end = i === notes.length - 1 || notes[i + 1].line !== n.line;
    const chord = harmonyAt(n.start, a, key),
      candidates = !strong && p.complexity > 0.75 ? all : diatonic;
    const target = center + Math.sin((i + seed * 3) * 0.65) * 2.5 * p.complexity + (end ? -1 : 0);
    for (const m of candidates) {
      const inChord = chord.includes(m % 12);
      bonus[m] = inChord ? (strong ? 3 : 1.6) : strong ? -1.5 : 0;
      distance[m] = 0.22 * Math.abs(m - target);
      finalBonus[m] = m % 12 === key.root ? 2 : inChord ? 1 : 0;
      variation[m] = Math.sin((m + 1) * (i + 1) * (seed + 2) * 0.79) * 0.35 * (seed ? 1 : 0.5);
    }
    let count = 0;
    for (let j = 0; j < beam.length; j++) {
      const b = beam[j],
        prev = b.m ?? opts.anchor ?? Math.round(center),
        prior = b.prev?.m,
        before = prev - prior;
      for (let q = 0; q < candidates.length; q++) {
        const m = candidates[q],
          delta = m - prev,
          d = Math.abs(delta);
        let score = b.score + bonus[m] + scaleBonus[m] - distance[m] - 0.24 * d - Math.max(0, d - 5) * 1.2;
        if (i > 1 && m === prev && prev === prior) score -= 2.2;
        if (i > 2 && m === prior && prev === b.prev.prev.m) score -= 0.45;
        if (end) score += finalBonus[m];
        if (i > 1 && Math.abs(before) > 5 && Math.sign(before) === Math.sign(delta)) score -= 1.4;
        score += variation[m];
        if (count === 12 && score <= bestScores[11]) continue;
        let k = Math.min(11, count);
        while (k && score > bestScores[k - 1]) {
          bestScores[k] = bestScores[k - 1];
          pitch[k] = pitch[k - 1];
          parent[k] = parent[k - 1];
          k--;
        }
        bestScores[k] = score;
        pitch[k] = m;
        parent[k] = j;
        if (count < 12) count++;
      }
    }
    const next = [];
    for (let k = 0; k < count; k++) next.push({ score: bestScores[k], m: pitch[k], prev: beam[parent[k]] });
    beam = next;
  }
  let best = beam[0];
  for (let i = notes.length - 1; i >= 0; i--) {
    notes[i].midi = best.m;
    best = best.prev;
  }
  return {
    bpm,
    notes,
    duration: Math.max(first, cursor),
    key: pcNames[key.root] + (key.minor ? ' minor' : ' major')
  };
}
// Render groups have exact timeline positions. Split on rests or at a bounded phrase boundary.
// Absence of a profile means the original 0.22 performance. Don't add a key
// to defaults: opening a saved project must preserve its score signature.
export const articulation = (params) => params?.articulation === 'flow' ? 'flow' : 'classic';

export function groups(notes, maxSeconds = 3.5, params) {
  const flow = articulation(params) === 'flow';
  const sorted = notes.slice().sort((a, b) => a.start - b.start),
    res = [];
  for (let start = 0; start < sorted.length; ) {
    let end = start + 1,
      boundary = 0;
    while (end < sorted.length) {
      const prev = sorted[end - 1],
        next = sorted[end],
        gap = next.start - prev.start - prev.duration;
      if (gap > 0.24) break;
      // Prefer a rest or the end of a word near the limit, even in fast passages.
      if (
        flow && prev.start + prev.duration - sorted[start].start >= maxSeconds * 0.65 &&
        (gap > 0.025 || prev.pause || prev.word !== next.word)
      )
        boundary = end;
      if (next.start + next.duration - sorted[start].start > maxSeconds) {
        if (boundary) end = boundary;
        break;
      }
      end++;
    }
    res.push(sorted.slice(start, end));
    start = end;
  }
  return res;
}
export function phoneFrames(phones, total, types) {
  const weights = phones.map((p) => (types[p] === 'vowel' ? 5 : types[p] === 'stop' ? 0.75 : 1)),
    sum = weights.reduce((a, b) => a + b, 0);
  total = Math.max(phones.length, total);
  const d = weights.map((w) => Math.max(1, Math.floor((total * w) / sum)));
  while (d.reduce((a, b) => a + b, 0) > total) {
    let j = d.indexOf(Math.max(...d));
    if (d[j] <= 1) break;
    d[j]--;
  }
  while (d.reduce((a, b) => a + b, 0) < total) {
    let j = weights.indexOf(Math.max(...weights));
    d[j]++;
  }
  return d;
}
export function packPhrase(notes, p, types, tokenMap, predicted = null, timingOnly = false) {
  const flow = articulation(p) === 'flow';
  const first = notes[0].start,
    head = 10,
    tail = 12;
  let cursor = 0,
    phones = ['SP'],
    dur = [head],
    lang = [0];
  const segments = [{ count: 1, frames: head, midi: notes[0].midi, note: null }];
  const add = (ph, frames, l, n) => {
    if (!Object.hasOwn(tokenMap, ph)) throw Error(`Модель не знает фонему ${ph}`);
    phones.push(ph);
    dur.push(frames);
    lang.push(l);
  };
  for (const n of notes) {
    let offset = Math.round((n.start - first) / FRAME);
    if (offset > cursor) {
      add('SP', offset - cursor, 0, null);
      segments.push({ count: 1, frames: offset - cursor, midi: n.midi, note: null });
      cursor = offset;
    }
    // 0.22 rounds each note independently and inserts silence only when
    // the next onset lies ahead of the accumulated frame cursor.
    const frames = flow ? Math.round((n.start - first + n.duration) / FRAME) - cursor : Math.round(n.duration / FRAME);
    const total = Math.max(n.phones.length, frames);
    let d = timingOnly ? null : phoneFrames(n.phones, total, types);
    const manual = timingOnly ? null : manualFrames(n.phoneWeights, total, n.phones.length);
    if (manual) d = manual;
    else if (!timingOnly && predicted && predicted.length >= phones.length + n.phones.length) {
      const raw = takeDurationWeights(
          n,
          Array.from(predicted.slice(phones.length, phones.length + n.phones.length), (x) =>
            Number.isFinite(x) ? Math.max(0.5, x) : 1
          ),
          types
        ),
        sum = raw.reduce((a, b) => a + b, 0);
      const w = raw.map((x, i) => (0.85 * x) / sum + (0.15 * d[i]) / total);
      d = w.map((x) => Math.max(1, Math.floor(x * total)));
      while (d.reduce((a, b) => a + b, 0) > total) {
        const i = d.indexOf(Math.max(...d));
        if (d[i] <= 1) break;
        d[i]--;
      }
      while (d.reduce((a, b) => a + b, 0) < total) {
        const i = w.indexOf(Math.max(...w));
        d[i]++;
      }
    }
    if (flow && !timingOnly && !manual && n.lang === 'ru' && n.phones.length > 1) {
      const nucleus = n.phones.findLastIndex((ph) => types[ph] === 'vowel');
      if (nucleus >= 0)
        for (let k = nucleus + 1; k < d.length; k++) {
          if (d[k] < 2 && d[nucleus] > Math.max(3, Math.ceil(total * 0.42))) {
            d[k]++;
            d[nucleus]--;
          }
        }
    }
    segments.push({ count: n.phones.length, frames: total, midi: n.midi, note: n.id ?? false });
    for (let j = 0; j < n.phones.length; j++) {
      const ph = n.phones[j];
      add(ph, timingOnly ? 0 : d[j], ph.includes('/') ? { ru: 11, en: 3, ja: 7 }[ph.split('/')[0]] || 0 : 0, n);
    }
    cursor += total;
  }
  add('SP', tail, 0, null);
  segments.push({ count: 1, frames: tail, midi: notes.at(-1).midi, note: null });
  const n = head + cursor + tail;
  if (timingOnly) return { phones, dur, lang, n, first, head, tail, segments };
  const f0 = new Float32Array(n),
    tension = new Float32Array(n),
    breathiness = new Float32Array(n),
    gender = new Float32Array(n),
    velocity = new Float32Array(n).fill(1),
    amp = new Float32Array(n);
  const profiles = notes.map((m) => takeProfile(m, p));
  const starts = [],
    counts = [];
  let frame = 0,
    idx = 0;
  for (const seg of segments) {
    if (seg.note !== null) {
      starts.push(frame);
      counts.push(seg.frames);
    }
    frame += seg.frames;
  }
  for (const m of notes) {
    const prior = notes[idx - 1];
    const exp = profiles[idx],
      start = starts[idx],
      count = counts[idx++];
    const delay = clamp(Number(exp.vibratoDelay ?? 0.19), 0, 1.5),
      rate = clamp(Number(exp.vibratoRate ?? 5.25), 3, 9);
    const vibrato = 0.5 * clamp(Number(exp.vibrato) || 0, 0, 1),
      scoop = Number(exp.scoop) || 0;
    const atk = Math.max(0, Number(exp.attack) || 0),
      rel = Math.max(0, Number(exp.release) || 0);
    const transition = !flow && prior && m.start - prior.start - prior.duration < 0.055
      ? 0.085 * clamp(exp.smooth ?? 0.5, 0, 1)
      : 0;
    const gain = m.gain ?? 1,
      energy = 0.8 + 0.25 * (exp.energy ?? 0.6),
      tone = m.midi + Number(m.pitchOffset || 0) / 100;
    const constant = !transition && !m.take && !scoop && !vibrato && !m.pitchCurve;
    const hz = constant ? freq(tone) : 0;
    const g = clamp(Number(exp.gender) || 0, -0.55, 0.55),
      speed = clamp(exp.speed || 1, 0.6, 1.5);
    for (let j = 0; j < count; j++) {
      const i = start + j,
        elapsed = flow ? (j / count) * m.duration : (i - head) * FRAME - (m.start - first),
        t = flow ? j / count : elapsed / m.duration,
        remaining = m.duration - elapsed;
      if (!m.unvoiced) {
        let midi = m.midi;
        if (!constant) {
          // Original onset glide precedes both pitch tuning and the user curve.
          if (elapsed >= 0 && elapsed < transition) {
            const x = elapsed / transition;
            midi = prior.midi + (m.midi - prior.midi) * (x * x * (3 - 2 * x));
          }
          if (flow) midi = tone;
          if (vibrato && m.duration > 0.25 && elapsed > delay) {
            const gate = clamp((elapsed - delay) / 0.18, 0, 1) * clamp(remaining / 0.08, 0, 1);
            midi += Math.sin(elapsed * 2 * Math.PI * rate) * vibrato * gate;
          }
          if (m.take) midi += takePitch(m, t);
          if (scoop) midi += scoop * Math.exp(-Math.max(0, elapsed) / 0.06);
          if (!flow) midi += (Number(m.pitchOffset || 0) + curveAt(m.pitchCurve, t)) / 100;
          else if (m.pitchCurve) midi += curveAt(m.pitchCurve, t) / 100;
        }
        f0[i] = constant ? hz : freq(midi);
      }
      tension[i] = clamp((exp.tension || 0) + (automate(m, 'tension', t, 0.5) - 0.5) * 0.9, -0.8, 0.8);
      breathiness[i] = clamp((exp.breath || 0) + (automate(m, 'breath', t, 0.5) - 0.5) * 0.9, -0.8, 0.8);
      gender[i] = g;
      velocity[i] = speed;
      const gate = (atk ? clamp(elapsed / atk, 0, 1) : 1) * (rel ? clamp(remaining / rel, 0, 1) : 1);
      amp[i] = gain * automate(m, 'gain', t, 1) * energy * (0.9 + 0.1 * Math.sin(Math.PI * clamp(t, 0, 1))) * gate;
    }
  }
  // Join both sides of a voiced boundary in semitone space. Leave hand-drawn
  // curves, rests, AP breaths and explicit zero smoothing alone.
  for (let j = 1; flow && j < notes.length; j++) {
    const a = notes[j - 1],
      b = notes[j],
      at = starts[j];
    if (
      a.unvoiced ||
      b.unvoiced ||
      a.pitchCurve ||
      b.pitchCurve ||
      at !== starts[j - 1] + counts[j - 1] ||
      Math.abs(b.start - a.start - a.duration) > 0.012
    )
      continue;
    const blend = clamp(profiles[j].smooth ?? 0.5, 0, 1);
    if (!blend || profiles[j - 1].smooth === 0) continue;
    const half = Math.min(
      Math.round((blend * 0.075) / FRAME),
      Math.floor((counts[j - 1] - 1) / 2),
      Math.floor((counts[j] - 1) / 2)
    );
    if (half < 1) continue;
    const left = at - half - 1,
      right = at + half,
      from = f0[left],
      to = f0[right];
    if (!(from > 0 && to > 0)) continue;
    const span = Math.log2(to / from);
    for (let k = left + 1; k < right; k++) {
      const x = (k - left) / (right - left),
        w = x * x * (3 - 2 * x);
      f0[k] = from * 2 ** (span * w);
      for (const v of [tension, breathiness, gender]) v[k] = v[left] + (v[right] - v[left]) * w;
    }
  }
  return { phones, dur, lang, f0, tension, breathiness, gender, velocity, amp, n, first, head, tail, segments };
}
