import {clamp} from './editing.mjs';
const pcs=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
export const COLORS=['#ad90d7','#79c7bc','#e2b77f','#83addf','#d995b8','#a7c980','#d2a3ed','#e39a83'];
export const MAX_TRACKS=8;
export function track(id,name,notes=[],params={},i=0){return {id,name,notes,params,color:COLORS[i%COLORS.length],volume:i?0.65:1,pan:i?0.35:0,mute:false,solo:false,lyrics:notes.map(n=>n.label).join(' '),language:'auto',preset:'classic',variant:0}}
export function audibleTracks(tracks){const solo=tracks.some(t=>t.solo&&!t.mute);return tracks.filter(t=>!t.mute&&(!solo||t.solo))}
function keyOf(k){const m=String(typeof k==='string'?k:k?.name||'C major').replaceAll('♯','#').match(/^([A-G][#b]?)(?:\s*([^\s]+))?/);if(!m)return{root:0,minor:false};let n=m[1];const flat={Db:'C#',Eb:'D#',Gb:'F#',Ab:'G#',Bb:'A#'};return {root:Math.max(0,pcs.indexOf(flat[n]||n)),minor:/^(minor|m|min)$/i.test(m[2]||'')}}
const pc=m=>((m%12)+12)%12;
function chordAt(time,analysis){const c=analysis?.harmony?.find(h=>time>=h.start&&time<h.end)?.name;if(!c)return null;const k=keyOf(c);return [k.root,pc(k.root+(k.minor?3:4)),pc(k.root+7)]}
export function harmonyNotes(notes,{key='C major',analysis=null,direction=1,low=36,high=84,id=()=>crypto.randomUUID()}={}){
 const byTime=notes.slice().sort((a,b)=>a.start-b.start),k=keyOf(key),scale=(k.minor?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11]).map(x=>pc(x+k.root));let prev=null;
 return byTime.map(n=>{const chord=chordAt(n.start,analysis),opts=[];for(let m=low;m<=high;m++){let d=(m-n.midi)*direction;if(d<3||d>12||!scale.includes(pc(m)))continue;let score=-Math.abs(d-3.5)*1.5+(chord?.includes(pc(m))?2:0)-(prev===null?0:Math.abs(m-prev)*.22);if(d===7)score-=.45;opts.push({m,score})}opts.sort((a,b)=>b.score-a.score);let midi=opts[0]?.m??clamp(n.midi+direction*(n.midi+direction*4<low||n.midi+direction*4>high?-4:4),low,high);if(midi===n.midi)midi=clamp(n.midi-direction*3,low,high);prev=midi;return {...structuredClone(n),id:'n'+id(),midi,expression:{...n.expression,breath:.12,tension:-.04},take:1}})
}
export function doubleNotes(notes,id=()=>crypto.randomUUID()){
 const sorted=notes.slice().sort((a,b)=>a.start-b.start);
 return sorted.map((n,i)=>({...structuredClone(n),id:'n'+id(),start:n.start+.018,duration:n.duration, take:i%2?2:1,expression:{...n.expression,gender:-.12,tension:-.04,breath:.08}}))
}
export function takeProfile(n,p){
 const base={...p,...n.expression},take=Number(n.take)||0;
 if(take===1)return {...base,breath:clamp((base.breath||0)+.16,-.8,.8),tension:clamp((base.tension||0)-.12,-.8,.8),vibrato:clamp((base.vibrato||0)*.82,0,1),vibratoRate:4.7};
 if(take===2)return {...base,breath:clamp((base.breath||0)-.09,-.8,.8),tension:clamp((base.tension||0)+.18,-.8,.8),vibrato:clamp((base.vibrato||0)*1.25,0,1),vibratoRate:5.8};
 if(take===3)return {...base,breath:clamp((base.breath||0)+.08,-.8,.8),tension:clamp((base.tension||0)+.04,-.8,.8),vibrato:clamp((base.vibrato||0)+.12,0,1),vibratoRate:5.1};
 return base
}
export function takePitch(n,t){
 const a=clamp(t,0,1),take=Number(n.take)||0;
 if(take===1)return -0.32*Math.exp(-a*12)+.045*Math.sin(a*Math.PI);
 if(take===2)return .22*Math.exp(-a*10)-.09*Math.sin(a*Math.PI);
 if(take===3)return -.18*Math.exp(-a*9)+.12*Math.sin(a*Math.PI)-.08*Math.pow(a,6);
 return 0
}
export function takeDurationWeights(n,w,types){
 const take=Number(n.take)||0;if(!take)return w;
 return w.map((x,i)=>x*(types[n.phones[i]]==='vowel'?(take===1?1.12:take===2?.94:1.04):(take===1?.86:take===2?1.10:1.13)))
}
export function trackSummary(tracks){return tracks.reduce((n,t)=>n+t.notes.length,0)}
export function loopBounds(notes,selected){
 const chosen=notes.filter(n=>selected.has(n.id));if(!chosen.length)return null;
 return [Math.min(...chosen.map(n=>n.start)),Math.max(...chosen.map(n=>n.start+n.duration))]
}
export function automate(n,key,t,def){
 const arr=n.automation?.[key];if(!Array.isArray(arr)||arr.length!==33)return def;
 const x=clamp(t,0,1)*32,i=Math.floor(x),f=x-i,lo=Number(arr[i]),hi=Number(arr[Math.min(32,i+1)]);
 return Number.isFinite(lo)&&Number.isFinite(hi)?clamp(lo+(hi-lo)*f,0,1):def
}
export function paintAutomation(old,from,to,def=.5){
 const a=Array.from({length:33},(_,i)=>Number.isFinite(old?.[i])?clamp(old[i],0,1):def);
 const i=clamp(Math.round(from.t*32),0,32),j=clamp(Math.round(to.t*32),0,32);
 for(let k=Math.min(i,j);k<=Math.max(i,j);k++){const f=i===j?1:(k-i)/(j-i);a[k]=Math.round(clamp(from.v+(to.v-from.v)*f,0,1)*1000)/1000}return a
}
export function expressionPad(x,y,p={}){
 x=clamp(x,0,1);y=clamp(y,0,1);
 return {...p,tension:(x-.5)*.8,breath:(.5-x)*.55,vibrato:.06+y*.75,vibratoRate:4.7+y*1.1,smooth:.36+y*.47,energy:.35+x*.5}
}
export function addBreaths(notes){
 const sorted=notes.filter(n=>!n.mute).slice().sort((a,b)=>a.start-b.start),out=[];
 for(let i=0;i<sorted.length;i++){const n=sorted[i],prev=sorted[i-1],prevEnd=prev?prev.start+prev.duration:0,gap=n.start-prevEnd;
  if(gap>=.28&&!n.unvoiced&&!prev?.unvoiced){const len=Math.min(.19,Math.max(.11,gap*.38)),start=n.start-len-.025;out.push({id:'breath-'+n.id,label:'AP',phones:['AP'],start,duration:len,midi:n.midi,gain:.62,unvoiced:true,lang:n.lang,expression:{breath:.25,tension:0}})}
  out.push(n)
 }return out
}
export function smartQuantize(notes,ids,step,strength=.6){
 if(!(step>0))return notes;
 const set=new Set(ids),sorted=notes.slice().sort((a,b)=>a.start-b.start),out=[];
 for(let i=0;i<sorted.length;i++){const n=sorted[i],prev=out.at(-1),next=sorted[i+1];let start=n.start;
  if(set.has(n.id)){const wanted=start+(Math.round(start/step)*step-start)*clamp(strength,0,1),lo=prev?prev.start+prev.duration:0,hi=next?next.start-n.duration:Infinity;start=hi>=lo?clamp(wanted,lo,hi):n.start}
  out.push({...n,start})
 }
 const byId=new Map(out.map(n=>[n.id,n]));return notes.map(n=>byId.get(n.id))
}
