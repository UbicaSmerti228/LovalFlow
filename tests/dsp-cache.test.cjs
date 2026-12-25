const assert=require('node:assert/strict'),VF=require('../dist/dsp.js');
const sr=11025,x=Float32Array.from({length:sr*2},(_,i)=>Math.sin(i*.1)*.25),y=Float32Array.from(x,v=>v*.5),cache=VF.createClipCache(1024*1024);
const c={sourceStart:0,sourceEnd:2,start:0,duration:1.75,shift:2,gain:-3};
const a=VF.renderVocal([x], [c],sr,cache);const c2={...c,gain:-6,start:.3};
assert.deepEqual(VF.renderVocal([x],[c2],sr,cache),VF.renderVocal([x],[c2],sr));assert.deepEqual(VF.renderVocal([y],[c2],sr,cache),VF.renderVocal([y],[c2],sr));assert.ok(cache.bytes<=1024*1024);cache.clear();assert.equal(cache.bytes,0);console.log('PASS audio editor: independent source identity, cached transform exact on gain/position changes, bounded cache.');
