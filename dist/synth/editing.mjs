// Independently implemented mobile editing primitives. Inspired by OpenUtauMobile's
// gesture and note-property workflows, not its platform-specific source code.
export const CURVE_SIZE=33;
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function cleanCurve(values,limit=200){
 return Array.from({length:CURVE_SIZE},(_,i)=>clamp(Number.isFinite(Number(values?.[i]))?Number(values[i]):0,-limit,limit));
}
export function curveAt(values,t){
 if(!Array.isArray(values)||values.length!==CURVE_SIZE)return 0;
 const x=clamp(t,0,1)*(CURVE_SIZE-1),i=Math.floor(x),f=x-i;
 return (Number(values[i])||0)*(1-f)+(Number(values[Math.min(i+1,CURVE_SIZE-1)])||0)*f;
}
export function drawCurve(values,from,to,limit=200){
 const a=cleanCurve(values,limit),i=clamp(Math.round(from.t*(CURVE_SIZE-1)),0,CURVE_SIZE-1),j=clamp(Math.round(to.t*(CURVE_SIZE-1)),0,CURVE_SIZE-1);
 for(let k=Math.min(i,j);k<=Math.max(i,j);k++){const f=i===j?1:(k-i)/(j-i);a[k]=Math.round(clamp(from.cents+(to.cents-from.cents)*f,-limit,limit));}
 return a;
}
export function manualFrames(weights,total,count=weights?.length){
 if(!Array.isArray(weights)||weights.length!==count||!count||weights.some(x=>!Number.isFinite(x)||x<=0))return null;
 total=Math.max(count,Math.round(total));const sum=weights.reduce((a,b)=>a+b,0),free=total-count;
 if(!Number.isFinite(sum)||sum<=0)return null;
 const exact=weights.map(w=>w/sum*free),out=exact.map(x=>1+Math.floor(x));
 const order=exact.map((v,i)=>({i,frac:v-Math.floor(v)})).sort((a,b)=>b.frac-a.frac||a.i-b.i);
 let remaining=total-out.reduce((a,b)=>a+b,0);
 for(let i=0;i<remaining;i++)out[order[i%count].i]++;
 return out;
}
export function axisIntent(dx,dy){
 dx=Math.abs(dx);dy=Math.abs(dy);
 if(dx<12&&dy<12)return 'pan';
 if(dx>dy*1.6)return 'x';
 if(dy>dx*1.6)return 'y';
 return 'both';
}
export function transposeGroup(notes,ids,delta,low=36,high=84){
 const set=new Set(ids),chosen=notes.filter(n=>set.has(n.id));
 if(!chosen.length)return null;
 const min=Math.min(...chosen.map(n=>n.midi)),max=Math.max(...chosen.map(n=>n.midi)),actual=clamp(delta,low-min,high-max);
 return notes.map(n=>set.has(n.id)?{...n,midi:n.midi+actual}:n);
}
export function quantizeGroup(notes,ids,step){
 if(!(step>0))return notes;
 const set=new Set(ids);return notes.map(n=>set.has(n.id)?{...n,start:Math.max(0,Math.round(n.start/step)*step)}:n);
}
export function clipboardNotes(notes,ids){
 const set=new Set(ids),a=notes.filter(n=>set.has(n.id)).sort((x,y)=>x.start-y.start);
 if(!a.length)return [];
 const offset=a[0].start;
 return a.map(n=>({...structuredClone(n),start:n.start-offset}));
}
export function pasteNotes(clip,at,idFactory){
 return clip.map(n=>({...structuredClone(n),id:idFactory(),start:Math.max(0,at)+n.start}));
}
