const assert=require('node:assert/strict'),T=require('../dist/transcribe.js');
const frames=[{t:0,pitch:60,rms:.1},{t:.04,pitch:60.2,rms:.1},{t:.08,pitch:null,rms:0},{t:.12,pitch:63.6,rms:.1},{t:.16,pitch:64.2,rms:.1},{t:.20,pitch:null,rms:0}];
const clips=[{id:1,start:1,sourceStart:0,sourceEnd:.24,duration:.48,shift:2}];
const r=T.notes(frames,clips);assert.equal(r.length,2);assert.equal(r[0].note,62);assert.equal(r[1].note,66);assert(Math.abs(r[0].start-1)<.001);assert(Math.abs(r[0].end-1.16)<.001);assert(Math.abs(r[1].start-1.24)<.001);assert.deepEqual(T.notes([],clips),[]);
console.log('PASS: transcription follows recorded pitches, retains silence and respects timing edits.');
