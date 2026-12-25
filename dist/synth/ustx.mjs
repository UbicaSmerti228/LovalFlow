import {load,JSON_SCHEMA} from './vendor/js-yaml.mjs';
import {cleanCurve,CURVE_SIZE,clamp} from './editing.mjs';
import {textUnits,FRAME} from './score.mjs';
const number=(v,label)=>{const n=Number(v);if(!Number.isFinite(n))throw Error('USTX: неверное поле '+label);return n};
export function parseUstx(text){
 if(typeof text!=='string'||text.length>8_000_000)throw Error('USTX: файл слишком большой');
 const p=load(text,{schema:JSON_SCHEMA});
 if(!p||!Array.isArray(p.voice_parts)||!Array.isArray(p.tracks))throw Error('Нужен проект OpenUtau .ustx с вокальными дорожками.');
 if(p.voice_parts.length>500||p.tracks.length>100)throw Error('USTX: слишком много дорожек или клипов.');
 return p;
}
export function trackOptions(p){
 return p.tracks.map((t,i)=>({i,name:String(t?.track_name||t?.singer||'Дорожка '+(i+1)),count:p.voice_parts.filter(q=>Number(q.track_no)===i).reduce((a,q)=>a+(Array.isArray(q.notes)?q.notes.length:0),0)})).filter(t=>t.count>0);
}
export function tempoMap(p){
 const res=number(p.resolution??480,'resolution');
 if(res<=0||res>100000)throw Error('USTX: разрешение тиков вне диапазона');
 const tempos=(Array.isArray(p.tempos)&&p.tempos.length?p.tempos:[{position:0,bpm:p.bpm||120}]).map(t=>({tick:number(t.position,'tempo.position'),bpm:number(t.bpm,'tempo.bpm')})).sort((a,b)=>a.tick-b.tick);
 if(tempos.some(t=>t.tick<0||t.bpm<10||t.bpm>1000))throw Error('USTX: неверный темп');
 if(tempos[0].tick!==0)tempos.unshift({tick:0,bpm:tempos[0].bpm});
 const segments=[];for(const t of tempos){const prev=segments.at(-1),start=prev?prev.sec+(t.tick-prev.tick)*60/(prev.bpm*res):0;segments.push({...t,sec:start})}
 const seconds=tick=>{const t=number(tick,'position');if(t<0)throw Error('USTX: отрицательная позиция');const s=segments.findLast(x=>x.tick<=t);return s.sec+(t-s.tick)*60/(s.bpm*res)};
 return {seconds,bpm:tempos[0].bpm,changes:new Set(tempos.map(t=>t.bpm)).size>1};
}
function samplePitch(points,duration,limit=200){
 const p=points.map(a=>({x:Number(a.x??a.X),y:Number(a.y??a.Y)*10,shape:a.shape})).filter(a=>Number.isFinite(a.x)&&Number.isFinite(a.y)).sort((a,b)=>a.x-b.x);
 if(!p.length)return undefined;
 return cleanCurve(Array.from({length:CURVE_SIZE},(_,i)=>{const t=i/(CURVE_SIZE-1)*duration*1000;if(t<=p[0].x)return p[0].y;if(t>=p.at(-1).x)return p.at(-1).y;let j=p.findIndex(a=>a.x>=t);let a=p[j-1],b=p[j],f=(t-a.x)/Math.max(.0001,b.x-a.x);if(a.shape==='io')f=(1-Math.cos(Math.PI*f))/2;else if(a.shape==='i')f=1-Math.cos(Math.PI*f/2);else if(a.shape==='o')f=Math.sin(Math.PI*f/2);return a.y+(b.y-a.y)*f}),limit);
}
export function importTrack(p,track,dict,language='auto',idFactory=()=>crypto.randomUUID(),{preserveTiming=false,preservePitch=false}={}){
 const map=tempoMap(p),source=[];for(const part of p.voice_parts.filter(q=>Number(q.track_no)===track)){if(!Array.isArray(part.notes))continue;const pos=number(part.position??0,'part.position');for(const n of part.notes){const tick=pos+number(n.position,'note.position'),end=tick+number(n.duration,'note.duration');if(end<=tick)throw Error('USTX: неположительная длительность');source.push({n,start:map.seconds(tick),duration:map.seconds(end)-map.seconds(tick)});if(source.length>2000)throw Error('USTX: максимум 2000 нот в одной партии')}}
 source.sort((a,b)=>a.start-b.start);
 const notes=[];let previous=null;
 for(const {n,start,duration} of source){if(start>7200||duration>120)throw Error('USTX: позиция или длительность вне диапазона');const midi=number(n.tone,'tone');if(midi<36||midi>84||!Number.isInteger(midi))throw Error('USTX: нота вне диапазона VocaFlow (C2–C6)');
  if(notes.length&&start<notes.at(-1).start+notes.at(-1).duration-.009)throw Error('USTX: выбранная партия содержит пересекающиеся ноты. VocaFlow пока синтезирует одну мелодическую линию.');
  let label=String(n.lyric??'').trim(),hint=String(n.phonetic_hint??'').trim(),match=label.match(/\[([^\]]+)\]/);if(match){hint=match[1];label=label.replace(match[0],'').trim()||match[0]}
  if(['R','SP','AP','br'].includes(label))continue;
  let phones,lng=language,stress=false;if(hint&&hint.split(/\s+/).every(x=>Object.hasOwn(dict.tokens,x)))phones=hint.split(/\s+/);
  else if(/^[+~\-]+$/.test(label)&&previous){const vowel=previous.phones.filter(x=>dict.types[x]==='vowel').at(-1);if(!vowel)throw Error('USTX: продолжение без гласной');phones=[vowel];lng=previous.lang}
  else {try{const u=textUnits(label,language,dict);phones=u.flatMap(q=>q.phones);lng=u[0].lang;stress=u.some(q=>q.stress)}catch(e){throw Error(`USTX: не удалось произнести «${label}». ${e.message}`)}}
  if(!phones.length||phones.some(x=>!Object.hasOwn(dict.tokens,x)))throw Error('USTX: несовместимые фонемы «'+label+'»');
  if(!preserveTiming&&duration<Math.max(.06,phones.length*FRAME))throw Error('USTX: нота «'+label+'» слишком короткая для этих фонем');
  const pitchLimit=preservePitch?1200:200;const pitchCurve=Array.isArray(n.pitch?.data)?samplePitch(n.pitch.data,duration,pitchLimit):undefined;
  const note={id:'n'+idFactory(),label,phones,start,duration,midi,gain:1,lang:lng,stress,word:notes.length,line:0,pause:0,expression:{},pitchOffset:clamp(Number(n.tuning)||0,-100,100)};if(pitchCurve)note.pitchCurve=pitchCurve;if(preserveTiming)note.sourcePreset=true;if(preservePitch&&pitchCurve)note.pitchLimit=Math.min(1200,Math.max(200,Math.ceil(Math.max(...pitchCurve.map(Math.abs))/100)*100));notes.push(note);previous=note;
 }
 if(!notes.length)throw Error('USTX: нет совместимых нот в выбранной дорожке.');
 return {notes,bpm:clamp(map.bpm,50,220),title:String(p.name||'OpenUtau project'),changes:map.changes};
}
