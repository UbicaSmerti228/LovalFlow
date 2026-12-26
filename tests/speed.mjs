// node tests/speed.mjs [path to a second dist/synth] — alternate the order to reduce thermal bias.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strict as assert } from 'node:assert';
const root = new URL('../dist/synth/', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root)));
const types = json('symbols.json'),
  tokens = json('models/phonemes.json');
const units = Array.from({ length: 600 }, (_, i) => ({
  label: 'ма',
  phones: ['ru/m', 'ru/a'],
  lang: 'ru',
  stress: i % 3 === 0,
  word: i,
  line: Math.floor(i / 12),
  pause: i % 12 === 11 ? 1 : 0
}));
const fixture = Array.from({ length: 12 }, (_, i) => ({
  ...units[i],
  start: i * 0.25,
  duration: 0.25,
  id: String(i),
  midi: 60,
  gain: 0.75,
  expression: {}
}));
const v = [];
for (const dir of [...process.argv.slice(2).map((p) => pathToFileURL(resolve(p) + '/')), root]) {
  const { plan, defaults } = await import(new URL('score.mjs', dir));
  const { prepare, postprocess, merge } = await import(new URL('engine.mjs', dir));
  const { localPresetPlan } = await import(new URL('presets.mjs', dir));
  const score = plan(units, defaults),
    p = prepare(fixture, defaults, types, tokens);
  const wave = Float32Array.from({ length: p.n * 512 }, (_, i) => Math.sin(i * 0.012) * 0.25);
  const clips = Array.from({ length: 20 }, (_, i) => ({ samples: postprocess(wave, p), start: i * 3 }));
  const notes = clips.map((c) => ({ start: c.start, duration: 3 }));
  const base = { notes: score.notes, params: defaults },
    edit = structuredClone(base);
  edit.notes[294].midi++;
  const tasks = [
    ['Melody (600 syllables)', () => plan(units, defaults), 1],
    ['Inputs (100 x 3 s)', () => prepare(fixture, defaults, types, tokens), 100],
    ['Envelope (20 x 3 s)', () => postprocess(wave, p), 20],
    ['Merge (60 s)', () => merge(clips, notes), 1],
    ['Local edit (600 notes)', () => localPresetPlan(base, edit), 1]
  ].map(([label, run, count]) => ({ label, run, count, ms: [] }));
  v.push({ tasks, score });
}
if (v.length === 2) assert.deepEqual(v[0].score, v[1].score);
let check = 0;
for (let i = -5; i < 21; i++)
  for (const subject of i % 2 ? [...v].reverse() : v)
    for (const t of subject.tasks) {
      const start = performance.now();
      for (let j = 0; j < t.count; j++) {
        const result = t.run();
        check += result.length || result.n || result.notes.length;
      }
      if (i >= 0) t.ms.push(performance.now() - start);
    }
for (const [i, t] of v[0].tasks.entries()) {
  const med = v.map((x) => x.tasks[i].ms.sort((a, b) => a - b)[10]);
  console.log(t.label, med.map((m) => m.toFixed(3) + ' ms').join(' → '), (med[0] / med.at(-1)).toFixed(2) + '×');
}
assert.ok(check);
