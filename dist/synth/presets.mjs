// Project templates are optional local, same-origin files; the public build includes no media.
// The private manifest refers to existing user-provided song project and notation only.
const root=new URL('../projects/',import.meta.url);
export async function fetchPresets(fetcher=fetch){
 try{const r=await fetcher(new URL('presets.json',root));if(!r.ok)return [];const v=await r.json();return Array.isArray(v.presets)?v.presets.filter(x=>x&&typeof x.id==='string'&&/^[a-z0-9-]+$/.test(x.id)&&typeof x.title==='string'&&/^[a-zA-Z0-9_.-]+\.vocaflow$/.test(x.project)&&/^[a-zA-Z0-9_.-]+\.ustx$/.test(x.score)).slice(0,20):[]}catch{return []}
}
export async function fetchPreset(p,fetcher=fetch){
 if(!p||!/^[a-zA-Z0-9_.-]+\.vocaflow$/.test(p.project)||!/^[a-zA-Z0-9_.-]+\.ustx$/.test(p.score))throw Error('Неизвестный шаблон');
 const [ar,sr]=await Promise.all([fetcher(new URL(p.project,root)),fetcher(new URL(p.score,root))]);if(!ar.ok||!sr.ok)throw Error('Шаблон недоступен. Откройте сохранённый .vocaflow или пустой проект.');
 const [project,score]=await Promise.all([ar.json(),sr.text()]);
 if(!project||typeof project.inst!=='string'||typeof project.voc!=='string'||!project.analysis||typeof score!=='string')throw Error('Шаблон не содержит обоих рендеров');
 return {project,score};
}
export function audioBytes(uri){
 if(typeof uri!=='string'||uri.length>100_000_000)throw Error('Некорректный аудиофайл');
 const m=uri.match(/^data:(audio\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
 if(!m)throw Error('Неверный формат аудио в проекте');
 const raw=atob(m[2]),bytes=Uint8Array.from(raw,x=>x.charCodeAt(0));return {mime:m[1],bytes};
}
function ordered(x){if(Array.isArray(x))return x.map(ordered);if(x&&typeof x==='object'){const obj=Object.create(null);for(const k of Object.keys(x).sort())if(x[k]!==undefined)obj[k]=ordered(x[k]);return obj}return x}
export function scoreSignature(tracks){const s=JSON.stringify(ordered(tracks.map(t=>({id:t.id,notes:t.notes,params:t.params}))));let a=2166136261,b=0x9e3779b9;for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),0x85ebca6b)}return s.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16)}
export function canReuseRender(ref,tracks){return !!ref?.ready&&ref.signature===scoreSignature(tracks)}
// Plan a local re-render against the exact saved notation. No missing material is invented.
import {groups} from './score.mjs';
function intervals(gs){return gs.map(g=>({g,start:g[0].start,end:Math.max(...g.map(n=>n.start+n.duration))}))}
function overlaps(a,b){return a.start<b.end-.004&&b.start<a.end-.004}
export function localPresetPlan(base,current){
 const old=base.notes.filter(n=>!n.mute),next=current.notes.filter(n=>!n.mute),a=intervals(groups(old)),b=intervals(groups(next));
 const full=scoreSignature([{id:'p',notes:[],params:base.params}])!==scoreSignature([{id:'p',notes:[],params:current.params}]);
 const key=n=>scoreSignature([{id:'n',notes:[n],params:{}}]),om=new Map(old.map(n=>[n.id,key(n)])),nm=new Map(next.map(n=>[n.id,key(n)])),changed=new Set([...om.keys(),...nm.keys()].filter(k=>full||om.get(k)!==nm.get(k)));
 const selected=new Set([...a,...b].filter(x=>x.g.some(n=>changed.has(n.id))));
 // Include both old and new phrases that touch an actually changed interval;
 // exact adjacent boundaries do not cascade into the rest of the song.
 let grew=true;while(grew){grew=false;for(const x of [...a,...b])if(!selected.has(x)&&[...selected].some(y=>overlaps(x,y))){selected.add(x);grew=true}}
 const ranges=[...selected].map(({start,end})=>({start:Math.max(0,start-.025),end:end+.025})).sort((x,y)=>x.start-y.start),merged=[];
 for(const q of ranges){const p=merged.at(-1);if(p&&q.start<=p.end)p.end=Math.max(p.end,q.end);else merged.push(q)}
 const notes=b.filter(x=>selected.has(x)).flatMap(x=>x.g);
 return {ranges:merged,notes,changed:changed.size,full};
}
export function splicePreset(base,patch,ranges,sr){
 const length=Math.max(base.length,patch?.length||0,...ranges.map(x=>Math.ceil(x.end*sr))),out=new Float32Array(length);out.set(base);const edge=Math.max(1,Math.floor(sr*.012));
 for(const r of ranges){const a=Math.max(0,Math.floor(r.start*sr)),b=Math.min(length,Math.ceil(r.end*sr)),fade=Math.min(edge,Math.floor((b-a)/2));for(let i=a;i<b;i++){const w=fade?Math.min(1,(i-a)/fade,(b-1-i)/fade):1;out[i]=(base[i]||0)*(1-w)+(patch?.[i]||0)*w}}
 return out
}
