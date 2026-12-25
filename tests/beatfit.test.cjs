const assert=require('node:assert/strict'),B=require('../dist/beatfit.js');
const clip=(id,start,len,src,pitch=60)=>({id,start,duration:len,sourceStart:src,sourceEnd:src+len,shift:0,gain:0,pitch,label:'test '+id});
const frames=(start,end)=>Array.from({length:Math.floor((end-start)/.02)},(_,i)=>({t:start+i*.02,rms:.1,pitch:60}));
const analysis={duration:8,beats:Array.from({length:16},(_,i)=>i*.5),tempo:120};
const a=[clip(1,.11,.4,0),clip(2,1.12,.4,1),clip(3,2.08,.4,2)];const f=[...frames(0,.35),...frames(1,1.35),...frames(2,2.35)];
const copy=structuredClone(a),r=B.plan(a,f,analysis,'balanced',8);
assert(r.metrics.changed>0);assert(r.metrics.afterMs<r.metrics.beforeMs);assert.deepEqual(a,copy);
const preserved=['id','sourceStart','sourceEnd','pitch','shift','gain','label'];
for(const [i,c] of r.clips.entries()){for(const k of preserved)assert.equal(c[k],a[i][k]);assert(c.start>=0);assert(c.duration>=a[i].duration*.88-.001&&c.duration<=a[i].duration*1.12+.001);if(i)assert(c.start>=r.clips[i-1].start+r.clips[i-1].duration-.001)}
const withPadding=[clip(1,.05,.6,0)];const pad=frames(.12,.48),pr=B.plan(withPadding,pad,analysis,'balanced',8);assert(pr.metrics.afterMs<=pr.metrics.beforeMs);
const silent=clip(4,4,.4,3);
const sr=B.plan([...a,silent],f,analysis,'tight',8);
assert.deepEqual(sr.clips[3],silent);assert.equal(sr.metrics.active,3);
assert.throws(()=>B.plan([a[0]],[],analysis),/слышимые/);
assert.throws(()=>B.plan([],[],analysis),/Нет вокальных/);
assert.throws(()=>B.plan(a,f,{beats:[0]},'balanced',8),/трёх/);
assert.throws(()=>B.plan([clip(1,0,1,0),clip(2,.5,1,1)],f,analysis),/перекрывающиеся/);
// Stress a dense set with adjacent, gapless clips; must keep slices and
// respect order and non-overlap even when the nearest grid points conflict.
const dense=Array.from({length:18},(_,i)=>clip(i+1,i*.19+.02,.19,i*.5));
const df=dense.flatMap(c=>frames(c.sourceStart+.03,c.sourceEnd-.01)).sort((a,b)=>a.t-b.t);
for(const mode of Object.keys(B.modes)){
 const q=B.plan(dense,df,analysis,mode,8);
 assert.equal(q.clips.length,dense.length);
 for(let i=0;i<q.clips.length;i++){assert.equal(q.clips[i].sourceStart,dense[i].sourceStart);assert(q.clips[i].duration>0);if(i>0)assert(q.clips[i].start>=q.clips[i-1].start+q.clips[i-1].duration-.00101)}
}
console.log('PASS BeatFit: measured onset alignment',r.metrics,'silence retained, no new pitches, safe sequence, edge cases.');
