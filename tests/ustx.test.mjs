import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseUstx,trackOptions,tempoMap,importTrack} from '../dist/synth/ustx.mjs';
const j=x=>JSON.parse(fs.readFileSync(new URL('../dist/synth/'+x,import.meta.url)));
const dict={ja:j('ja.json'),cmu:j('cmu.json'),types:j('symbols.json'),tokens:j('models/phonemes.json')};
const fixture=`name: Test
ustx_version: '0.6'
tempos:
- position: 0
  bpm: 120
- position: 480
  bpm: 60
tracks:
- track_name: Voice
  singer: CHiAKi
- track_name: Accompaniment
voice_parts:
- position: 0
  track_no: 0
  duration: 960
  notes:
  - position: 0
    duration: 480
    tone: 60
    lyric: ма
    tuning: -10
    pitch:
      snap_first: false
      data:
      - {x: 0, y: 0, shape: l}
      - {x: 500, y: 10, shape: l}
  - position: 480
    duration: 480
    tone: 62
    lyric: '+'
wave_parts: []
`;
const p=parseUstx(fixture);assert.deepEqual(trackOptions(p),[{i:0,name:'Voice',count:2}]);assert.equal(tempoMap(p).seconds(960),1.5);
let id=0;const r=importTrack(p,0,dict,'auto',()=>String(++id));assert.equal(r.notes.length,2);assert.equal(r.notes[0].duration,.5);assert.equal(r.notes[1].duration,1);assert.equal(r.notes[0].pitchOffset,-10);assert.equal(r.notes[0].pitchCurve.at(-1),100);assert.deepEqual(r.notes[1].phones,['ru/a']);assert.equal(r.changes,true);
const bad=structuredClone(p);bad.voice_parts[0].notes[1].position=200;assert.throws(()=>importTrack(bad,0,dict,'auto'),/пересекающиеся/);
assert.throws(()=>parseUstx('bad: 1'),/проект OpenUtau/);
const json=parseUstx(JSON.stringify(p));assert.equal(trackOptions(json)[0].count,2);
console.log('PASS USTX: YAML and JSON, track picker, changing tempo, lyric continuation, tuning/curve conversion, overlap rejection.');
