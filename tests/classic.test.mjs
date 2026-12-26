import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { articulation, defaults, FRAME, freq, groups, packPhrase } from '../dist/synth/score.mjs';
import { cacheKey } from '../dist/synth/engine.mjs';
import { neuralKey } from '../dist/synth/performance.mjs';
import { localPresetPlan } from '../dist/synth/presets.mjs';

const read = path => JSON.parse(readFileSync(new URL('../dist/synth/' + path, import.meta.url)));
const types = read('symbols.json'), tokens = read('models/phonemes.json');
const classic = { ...defaults, smooth: 1, vibrato: 0 };
const flow = { ...classic, articulation: 'flow' };
const note = { id: 'a', midi: 60, start: 0, duration: FRAME * 20, phones: ['ru/m','ru/a'], lang: 'ru' };
const next = { ...note, id: 'b', start: note.duration, midi: 65, pitchCurve: Array(33).fill(100) };
const pair = [note, next];
const pack = (notes, params, predicted = null) => packPhrase(notes, params, types, tokens, predicted);
assert.equal(articulation(defaults), 'classic');
assert.equal(articulation({}), 'classic');
assert.equal(articulation({ articulation: 'unknown' }), 'classic');
const a = pack(pair, classic), b = pack(pair, flow);
const boundary = a.head + 20;
assert.equal(a.f0[boundary-1], Math.fround(freq(60)));
assert.equal(a.f0[boundary], Math.fround(freq(61)));
assert.equal(a.f0[boundary+8], Math.fround(freq(66)));
assert.equal(b.f0[boundary], Math.fround(freq(66)));
assert.equal(pack(pair, { ...classic, smooth: 0 }).f0[boundary], b.f0[boundary]);
assert.notEqual(cacheKey(pair, classic), cacheKey(pair, flow));
assert.notEqual(neuralKey(pair, classic), neuralKey(pair, flow));
const legato = pair.map(n => ({...n, lang: 'en', phones: ['en/ah']}));
assert.equal(pack(legato, classic).f0[boundary], a.f0[boundary]);

// Reference 0.22 rounds each duration independently.
const timed = Array.from({length: 5}, (_, i) => ({...note, id:String(i), start:i*.25, duration:.25}));
assert.deepEqual(pack(timed, classic).segments.filter(s=>s.note).map(s=>s.frames), [22,22,22,22,22]);
const fast = packPhrase(timed, classic, types, tokens, null, true);
assert.deepEqual(fast.segments, pack(timed, classic).segments);
const ending = [{...note, phones:['ru/a','ru/s']}];
const weights = Float32Array.of(1,100,1,1);
assert.deepEqual(pack(ending, classic, weights).dur.slice(1,-1), [19,1]);
assert.deepEqual(pack(ending, flow, weights).dur.slice(1,-1), [18,2]);
assert.deepEqual(pack(ending, classic, new Float32Array(0)).dur, pack(ending, classic).dur);

// Local replacement must use the exact same boundaries as the render worker.
const many = Array.from({length: 9}, (_,i) => ({
  ...note, start:i*.5, duration:.5, word:Math.floor(i/2), id:String(i)
}));
for (const [params, count] of [[classic,7],[flow,6]]) {
  const base = { notes: many, params }, edit = structuredClone(base);
  edit.notes[0].midi++;
  assert.equal(groups(many, undefined, params)[0].length, count);
  assert.equal(localPresetPlan(base, edit).notes.length, count);
}
console.log('PASS 0.22 onset, curves, frame rounding, final consonants, cache isolation and partial renders.');
