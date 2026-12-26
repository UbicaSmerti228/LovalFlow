import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accentOf, installDictionary } from '../dist/synth/accent.mjs';
import { textUnits, plan, defaults, packPhrase, groups, FRAME, freq } from '../dist/synth/score.mjs';
import { localPresetPlan, splicePreset } from '../dist/synth/presets.mjs';
import { modePolicy } from '../dist/synth/performance.mjs';

const read = (file) => readFileSync(new URL('../dist/synth/' + file, import.meta.url));
const d = {
  types: JSON.parse(read('symbols.json')),
  tokens: JSON.parse(read('models/phonemes.json')),
  cmu: JSON.parse(read('cmu.json')),
  ja: JSON.parse(read('ja.json'))
};
const units = (text, lang = 'auto') => textUnits(text, lang, d);
const phones = (text) => units(text).flatMap((u) => u.phones);
assert.equal(accentOf('за́мок').pos, 1);
assert.equal(accentOf('замо́к').pos, 3);
assert.throws(() => installDictionary(new ArrayBuffer(4)));
installDictionary(Uint8Array.from(read('ru-stress.bin')).buffer);
for (const expected of 'пробужде́ние терпи́ старе́ть молоко́ опусти́ роди́лся краси́вее лесно́й смотрю́ тишина́ серебро́ синтеза́тор сбере́чь'.split(
  ' '
)) {
  const word = expected.replace('́', ''),
    index = expected.indexOf('́') - 1;
  assert.equal(accentOf(word).pos, index, word);
  assert.equal(accentOf(word.toUpperCase()).pos, index);
}
assert.equal(accentOf('пробуждение').source, 'dictionary');
assert.equal(accentOf('поет').word, 'поёт');
assert.equal(accentOf('синее').pos, 1);
assert.equal(accentOf('синее').source, 'guess');
assert.equal(accentOf('летнее').pos, 1);
assert.equal(accentOf('сине́е').pos, 3);
assert.equal(accentOf('сильнее').pos, 5);
assert.deepEqual(units('синее небо').map((u) => u.stress), [true, false, false, true, false]);
for (const word of [
  'смотри',
  'смех',
  'осмотр',
  'смеркалось',
  'самолёт',
  'смущение',
  'смешной',
  'посмотрим',
  'смысл',
  'смартфон'
]) {
  assert.deepEqual(phones(word.toUpperCase()), phones(word));
}
assert.deepEqual(
  units('СМОТРИ').map((n) => n.stress),
  [false, true]
);
assert.deepEqual(phones('МКС'), phones('эм ка эс'));
assert.deepEqual(phones('СМ'), phones('эс эм'));
assert.deepEqual(textUnits('СМ', 'auto', { ...d, custom: { см: ['ru/s', 'ru/e', 'ru/m'] } })[0].phones, [
  'ru/s',
  'ru/e',
  'ru/m'
]);
assert.deepEqual(phones('любовь').at(-1), 'ru/fj');
assert(!phones('солнце').includes('ru/l'));
assert(!phones('сердце').includes('ru/d'));
assert.equal(phones('счастье')[0], 'ru/shj');
assert(!phones('здравствуй').includes('ru/f'));
for (const word of ['синего', 'нового', 'милого', 'моего', 'его']) assert.equal(phones(word).at(-2), 'ru/v');
for (const word of ['дорого', 'строго', 'много', 'немного']) assert.equal(phones(word).at(-2), 'ru/g');
assert.deepEqual(units('смеяться').at(-1).phones, ['ru/c', 'ru/A']);
assert.equal(phones('в доме')[0], 'ru/v');
assert.equal(phones('в поле')[0], 'ru/f');
assert(phones('семья').includes('ru/j'));
assert(phones('здесь').includes('ru/sj'));
for (const [text, lang] of [
  ['вечером в лесу, люблю тебя', 'ru'],
  ['Hello world', 'en'],
  ['こんにちは', 'ja'],
  ['Море Hello こんにちは', 'auto'],
  ['ЗВЁЗДЫ, весна! Будет тепло', 'auto'],
  ['[ru/s ru/a]', 'auto']
]) {
  const u = units(text, lang);
  for (const item of u) for (const ph of item.phones) assert(Object.hasOwn(d.tokens, ph), ph);
  const { notes } = plan(u, { ...defaults, bpm: 125 });
  for (const g of groups(notes)) {
    const prepared = packPhrase(g, defaults, d.types, d.tokens);
    assert(prepared.f0.every(Number.isFinite));
    assert.equal(
      prepared.dur.reduce((a, b) => a + b),
      prepared.n
    );
  }
}
for (const analysis of [null, { beats: [0, 0.29, 0.55, 0.88] }]) {
  const score = plan(units('Смотри, солнце'), { bpm: 120, analysis }).notes;
  assert(Math.abs(score[0].start + score[0].duration - score[1].start) < 0.0001);
  assert(score[2].start - score[1].start - score[1].duration > 0.2);
}
const first = { ...units('ма')[0], start: 0, duration: 0.25, id: 1, midi: 60 },
  second = { ...first, start: 0.25, id: 2, midi: 66 };
const pack = (a, b, smooth = 1) => packPhrase([a, b], { ...defaults, articulation: 'flow', smooth, vibrato: 0 }, d.types, d.tokens);
const p = pack(first, second),
  at = p.head + p.segments[1].frames;
assert(p.f0[at - 1] > freq(60) && p.f0[at] < freq(66));
assert(Math.abs(12 * Math.log2(p.f0[at] / p.f0[at - 1])) < 1);
assert.equal(pack(first, second, 0).f0[at], Math.fround(freq(66)));
assert.equal(pack(first, { ...second, pitchCurve: Array(33).fill(100) }).f0[at], Math.fround(freq(67)));
assert.equal(pack(first, { ...second, unvoiced: true }).f0[at], 0);
const spaced = pack(first, { ...second, start: 0.37 });
assert(spaced.f0.slice(at, at + 7).every((x) => x === 0));
const many = Array.from({ length: 15 }, (_, i) => ({ ...first, id: i, start: i * 0.25, word: i >> 1 }));
const q = packPhrase(many, { ...defaults, articulation: 'flow' }, d.types, d.tokens);
assert.equal(q.n - q.head - q.tail, Math.round(3.75 / FRAME));
const base = { notes: many, params: defaults },
  edit = structuredClone(base);
edit.notes[1].midi++;
const { ranges } = localPresetPlan(base, edit);
const samples = new Float32Array(4000).fill(0.25);
const splice = splicePreset(samples, new Float32Array(4000), ranges, 1000);
const boundary = groups(many)[1][0].start * 1000;
assert.deepEqual(splice.slice(boundary), samples.slice(boundary));
assert.equal(modePolicy('auto', 8, true, 8, true).retainNames.length, 4);
assert.equal(modePolicy('safe', 8, true, 8, true).retainNames.length, 0);
console.log(
  'PASS: dictionary, overrides, casing, initials, multilingual text, timing, legato, adjacent phrases and mobile budgets.'
);
