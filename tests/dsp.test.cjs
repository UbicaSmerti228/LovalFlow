const assert=require('node:assert/strict'), VF=require('../dist/dsp.js');
const sr=11025,n=sr*2;
// Numeric signals for DSP unit tests; no song/audio artifact.
const silence=new Float32Array(n);assert.equal(VF.analyze(silence,sr).tempo,null);
const tone=Float32Array.from({length:n},(_,i)=>.3*Math.sin(2*Math.PI*220*i/sr));
const f=VF.pitchFrames(tone,sr).filter(x=>x.pitch!==null);
assert(f.length>20);assert(Math.abs(f[Math.floor(f.length/2)].pitch-57)<.6);
const p=VF.phrases(f,2);assert(p.length>=1);
const r=VF.transform(tone,n,1,sr);assert.deepEqual(r,tone);
const s=VF.transform(tone,Math.floor(n*1.25),2**(3/12),sr);assert.equal(s.length,Math.floor(n*1.25));assert(s.some(x=>Math.abs(x)>.01));
const est=VF.pitchFrames(s,sr).filter(x=>x.pitch!==null);assert(est.length>0);console.log('Transformed pitch estimate median',est.sort((a,b)=>a.pitch-b.pitch)[Math.floor(est.length/2)].pitch);
const rr=VF.renderVocal([tone],[{sourceStart:0,sourceEnd:2,start:.25,duration:1.5,shift:0,gain:-6}],sr);assert.equal(rr[0].length,Math.ceil(1.75*sr));assert(rr[0].slice(0,Math.floor(sr*.25)).every(a=>a===0));
const wav=VF.wav(rr,sr);const v=new DataView(wav);assert.equal(v.getUint32(24,true),sr);assert.equal(v.getUint32(40,true),wav.byteLength-44);
const pulses=new Float32Array(sr*15);for(let t=0;t<15;t+=.5){let j=Math.round(t*sr);for(let k=0;k<200&&j+k<pulses.length;k++)pulses[j+k]=Math.exp(-k/40)*.8*(k%2?1:-1)}
const a=VF.analyze(pulses,sr);console.log('Pulse interval BPM estimate',a.tempo);assert(a.tempo!==null&&Math.abs(a.tempo-120)<12);assert(a.beats.length>20);
console.log('Passed: silence, input pitch, edit duration, delay, output WAV, measured tempo.')
assert(Math.abs(a.tempo-120)<=3,'refined beat tempo');
assert(a.beats[0]<.07,'beat phase must be near first test pulse');
assert(Math.abs(a.beats[10]-5)<.10,'beat tracking must not drift over ten pulses');
console.log('PASS fine transient tracking:',a.beats.slice(0,5));
assert(a.harmony.every(c=>c.name===null),'broadband impulses are not chords');
