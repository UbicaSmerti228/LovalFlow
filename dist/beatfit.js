/* BeatFit — align existing audio only. No new notes, lyrics or audio sources. */
(function(root,factory){const api=factory();if(typeof module==='object')module.exports=api;else root.BeatFit=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const modes={
  gentle:{div:2,shift:.16,stretch:.045,move:1.10,warp:4.5,join:1.0,internal:.15},
  balanced:{div:2,shift:.32,stretch:.12,move:.48,warp:2.2,join:.65,internal:.30},
  tight:{div:4,shift:.48,stretch:.20,move:.20,warp:1.30,join:.40,internal:.40}
};
const median=a=>{const b=a.slice().sort((x,y)=>x-y);return b[Math.floor(b.length/2)]};
function lower(a,x,key=v=>v){let l=0,r=a.length;while(l<r){const m=(l+r)>>>1;if(key(a[m])<x)l=m+1;else r=m}return l}
function near(grid,x,radius=3){const i=lower(grid,x);return grid.slice(Math.max(0,i-radius),Math.min(grid.length,i+radius+1)).sort((a,b)=>Math.abs(a-x)-Math.abs(b-x))}
function distance(grid,x){const i=lower(grid,x);return Math.min(i<grid.length?Math.abs(grid[i]-x):Infinity,i>0?Math.abs(grid[i-1]-x):Infinity)}
function makeGrid(beats,div,duration){
  const b=[...new Set(beats.filter(x=>Number.isFinite(x)&&x>=0&&x<=duration))].sort((a,b)=>a-b);
  if(b.length<3)throw Error('Для подгонки нужно не меньше трёх найденных долей');
  let intervals=b.slice(1).map((x,i)=>x-b[i]).filter(x=>x>.075);
  if(!intervals.length)throw Error('Не удалось определить интервалы между долями');
  const period=median(intervals),g=[];
  for(let i=0;i<b.length-1;i++){let gap=b[i+1]-b[i];if(gap<=0)continue;g.push(b[i]);if(gap<=period*1.6)for(let k=1;k<div;k++)g.push(b[i]+gap*k/div)}
  g.push(b[b.length-1]);return{grid:g,period};
}
function activeAnchors(c,frames){
  const from=lower(frames,c.sourceStart,f=>f.t),to=lower(frames,c.sourceEnd,f=>f.t);
  if(from>=to)return null;let peak=0;for(let i=from;i<to;i++)peak=Math.max(peak,frames[i].rms||0);
  if(peak<.008)return null;
  const threshold=Math.max(.008,peak*.12);let first=-1,last=-1,peaks=[],prev=0;
  for(let i=from;i<to;i++){const f=frames[i],r=f.rms||0;if(r>=threshold){if(first<0)first=i;last=i;if(r-prev>Math.max(.009,peak*.12))peaks.push({t:f.t,strength:r-prev})}prev=r}
  if(first<0)return null;
  const length=c.sourceEnd-c.sourceStart,attack=clamp((frames[first].t-c.sourceStart)/length,0,1);
  const release=clamp((frames[last].t+.04-c.sourceStart)/length,attack,1);
  const internal=[];for(const p of peaks.sort((a,b)=>b.strength-a.strength)){if(internal.length>=4)break;if(p.t-frames[first].t<.12||frames[last].t-p.t<.06||internal.some(x=>Math.abs(x*length+c.sourceStart-p.t)<.13))continue;internal.push(clamp((p.t-c.sourceStart)/length,attack,release))}
  return {attack,release,internal};
}
const onset=(c,a)=>c.start+c.duration*a.attack;
const end=(c,a)=>c.start+c.duration*a.release;
function plan(clips,frames,analysis,mode='balanced',instrumentDuration){
  const p=modes[mode]||modes.balanced, dur=Number(instrumentDuration||analysis?.duration);
  if(!Array.isArray(clips)||!clips.length)throw Error('Нет вокальных фраз для подгонки');
  if(!Number.isFinite(dur)||dur<=0||!analysis||!Array.isArray(analysis.beats))throw Error('Сначала загрузите инструментал и определите доли');
  if(!Array.isArray(frames))throw Error('Нет анализа вокала');
  if(clips.length>12000)throw Error('Слишком много фраз для подгонки');
  if(clips.some(c=>!c||!Number.isFinite(c.start)||!Number.isFinite(c.duration)||c.start<0||c.duration<=0||!Number.isFinite(c.sourceStart)||!Number.isFinite(c.sourceEnd)||c.sourceEnd<=c.sourceStart))throw Error('Некорректная разметка фраз');
  if(new Set(clips.map(c=>c.id)).size!==clips.length)throw Error('Повторяющиеся идентификаторы фраз');
  const {grid,period}=makeGrid(analysis.beats,p.div,dur);
  const sorted=clips.slice().sort((a,b)=>a.start-b.start||a.id-b.id);
  if(sorted.some((c,i)=>i>0&&c.start<sorted[i-1].start+sorted[i-1].duration-.001))throw Error('Есть перекрывающиеся фразы: уберите перекрытия перед автоподгонкой');
  const vocalFrames=frames.filter(f=>f&&Number.isFinite(f.t)).slice().sort((a,b)=>a.t-b.t);
  const data=sorted.map(c=>({c,a:activeAnchors(c,vocalFrames)}));
  const usable=data.filter(({c,a})=>a&&onset(c,a)<=dur&&onset(c,a)>=grid[0]-period&&onset(c,a)<=grid[grid.length-1]+period);
  if(!usable.length)throw Error('Не найдены слышимые фразы в пределах инструментала');
  const norm=Math.max(.08,period/p.div);
  function candidates({c,a}){
    const orig={...c};
    if(!a||onset(c,a)>dur||onset(c,a)<grid[0]-period||onset(c,a)>grid[grid.length-1]+period)return [{clip:orig,cost:0}];
    const current=onset(c,a),finish=end(c,a),maxMove=Math.min(1.0,Math.max(.04,period*p.shift));
    const maxStretch=p.stretch,sourceLen=c.sourceEnd-c.sourceStart;
    const minDur=Math.max(sourceLen*.5,c.duration*(1-maxStretch));
    const maxDur=Math.min(sourceLen*1.8,c.duration*(1+maxStretch),660);
    const cost=q=>{
      const delta=(onset(q,a)-current)/norm,scale=q.duration/c.duration;
      const startError=distance(grid,onset(q,a))/norm;
      const inside=a.internal.length?a.internal.reduce((s,f)=>s+Math.min(1,distance(grid,q.start+q.duration*f)/norm)**2,0)/a.internal.length:0;
      const releaseError=distance(grid,end(q,a))/norm;
      return startError**2*4+p.internal*inside+.10*Math.min(1,releaseError)**2+p.move*delta**2+p.warp*Math.log(scale)**2*4;
    };
    const pool=[orig];const aims=[current,...near(grid,current,3).filter(t=>Math.abs(t-current)<=maxMove)];
    for(const t of aims){
      const ds=[c.duration,clamp(c.duration*(1-maxStretch*.6),minDur,maxDur),clamp(c.duration*(1+maxStretch*.6),minDur,maxDur)];
      if(a.release-a.attack>.15){for(const e of near(grid,finish+(t-current),2)){const d=(e-t)/(a.release-a.attack);if(d>=minDur&&d<=maxDur)ds.push(d)}}
      for(const d of ds){
        if(!Number.isFinite(d)||d<minDur-.001||d>maxDur+.001)continue;
        const start=t-d*a.attack;
        // Never trim a source interval; do not extend an existing clip beyond
        // the original project tail or introduce overlap with another clip.
        if(start<-.00001||Math.abs(start-c.start)>maxMove+c.duration*maxStretch*a.attack+.001||start+d>Math.max(dur,c.start+c.duration)+.001||start>600||start+d>660)continue;
        pool.push({...c,start:Math.max(0,start),duration:d});
      }
    }
    const seen=new Set(),out=[];
    for(const clip of pool){const k=Math.round(clip.start*1000)+':'+Math.round(clip.duration*1000);if(seen.has(k))continue;seen.add(k);out.push({clip,cost:cost(clip)})}
    const best=out.slice(1).sort((a,b)=>a.cost-b.cost).slice(0,23);
    return[out[0],...best];
  }
  const options=data.map(candidates),parents=[],score=[];
  const joinCost=(prev,next,origPrev,origNext)=>{
    const gap0=origNext.start-origPrev.start-origPrev.duration,gap=next.start-prev.start-prev.duration;
    const continuity=(gap-gap0)/Math.max(.14,period);
    return p.join*continuity**2;
  };
  for(let i=0;i<options.length;i++){
    const row=options[i],s=new Float64Array(row.length).fill(Infinity),parent=new Int32Array(row.length).fill(-1);
    for(let j=0;j<row.length;j++){
      if(i===0){s[j]=row[j].cost;continue}
      for(let k=0;k<options[i-1].length;k++){
        const a=options[i-1][k].clip,b=row[j].clip;
        if(a.start+a.duration>b.start+.001)continue;
        const v=score[i-1][k]+row[j].cost+joinCost(a,b,sorted[i-1],sorted[i]);
        if(v<s[j]){s[j]=v;parent[j]=k}
      }
    }
    score.push(s);parents.push(parent)
  }
  const last=score.length-1;let ix=0;for(let j=1;j<score[last].length;j++)if(score[last][j]<score[last][ix])ix=j;
  if(!Number.isFinite(score[last][ix]))throw Error('Не найдена безопасная последовательность фраз');
  let fitted=new Array(data.length);
  for(let i=last;i>=0;i--){fitted[i]=options[i][ix].clip;ix=parents[i][ix]}
  const byId=new Map(fitted.map(c=>[c.id,c]));
  let before=0,after=0,changed=0,totalMove=0;
  for(const {c,a} of usable){const q=byId.get(c.id);before+=distance(grid,onset(c,a));after+=distance(grid,onset(q,a));if(Math.abs(q.start-c.start)>.002||Math.abs(q.duration-c.duration)>.002){changed++;totalMove+=Math.abs(onset(q,a)-onset(c,a))}}
  return{clips:clips.map(c=>byId.get(c.id)),metrics:{changed,active:usable.length,total:clips.length,beforeMs:Math.round(before/usable.length*1000),afterMs:Math.round(after/usable.length*1000),meanMoveMs:changed?Math.round(totalMove/changed*1000):0,gridDivision:p.div,periodMs:Math.round(period*1000)}};
}
return{plan,makeGrid,activeAnchors,modes,distance};
});
