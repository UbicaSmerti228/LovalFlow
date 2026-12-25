// Memory-bounded caches. A cache entry is evicted by bytes, not just phrase count.
export class ByteCache {
 constructor(maxBytes,maxEntries=128){this.maxBytes=maxBytes;this.maxEntries=maxEntries;this.bytes=0;this.values=new Map()}
 get size(){return this.values.size}
 has(key){return this.values.has(key)}
 get(key){const e=this.values.get(key);if(!e)return undefined;this.values.delete(key);this.values.set(key,e);return e.value}
 set(key,value){this.delete(key);const bytes=estimateBytes(value)+String(key).length*2;if(bytes>this.maxBytes)return this;this.values.set(key,{value,bytes});this.bytes+=bytes;while(this.bytes>this.maxBytes||this.size>this.maxEntries)this.delete(this.values.keys().next().value);return this}
 delete(key){const e=this.values.get(key);if(!e)return false;this.bytes-=e.bytes;return this.values.delete(key)}
 keys(){return this.values.keys()}
 clear(){this.values.clear();this.bytes=0}
}
export function estimateBytes(x){if(x==null)return 0;if(ArrayBuffer.isView(x))return x.byteLength;if(x instanceof ArrayBuffer)return x.byteLength;if(Array.isArray(x))return x.reduce((n,v)=>n+estimateBytes(v),0);if(typeof x==='object')return Object.values(x).reduce((n,v)=>n+estimateBytes(v),0);return typeof x==='string'?x.length*2:8}
// Only parameters consumed before the vocoder appear in the raw-waveform key.
// Gain and energy are exclusively postprocess envelope; exclude those, and attack/release.
function stripEnvelope(exp={}){const {gain,energy,attack,release,complexity,rangeLow,rangeHigh,autoBreath,...rest}=exp||{};return rest}
export function neuralKey(notes,p){
 const start=notes[0].start;return JSON.stringify([notes.map(({id,start:at,word,line,lang,label,gain,expression,expressionMap,automation,pitchOffset,...n})=>{
 const {gain:gainCurve,...autom}=automation||{};return {...n,pitchOffset:Number(pitchOffset)||0,start:Number((at-start).toFixed(5)),expression:stripEnvelope(expression),automation:autom}},),stripEnvelope(p)])
}
export function phaseKey(kind,...fields){return JSON.stringify([kind,...fields.map(x=>ArrayBuffer.isView(x)?Array.from(x):x)])}
export const retainedModels=new Set(['acoustic','vocoder']);
export class SessionPool {
 constructor(retain=false){this.retain=retain;this.sessions=new Map()}
 async acquire(name,create){let session=this.sessions.get(name);if(session)return {session,reused:true,retained:true};session=await create();const retained=Array.isArray(this.retain)?this.retain.includes(name):!!this.retain&&retainedModels.has(name);if(retained)this.sessions.set(name,session);return {session,reused:false,retained}}
 async discard(name,session){if(this.sessions.get(name)===session)this.sessions.delete(name);await session.release()}
 async clear(){for(const s of this.sessions.values())try{await s.release()}catch{}this.sessions.clear()}
}
export const modePolicy=(mode,deviceMemory=4,mobile=false,cores=1,isolated=false)=>{const mem=Number(deviceMemory)||4,fast=mode==='fast'||(mode==='auto'&&mem>=8&&!mobile);return {retain:fast&&mem>=4,retainNames:fast&&mem>=4?(mode==='fast'&&mem>=8&&!mobile?['acoustic','vocoder','variance','linguistic-variance']:['acoustic','vocoder']):[],threads:isolated?Math.max(1,Math.min(fast?4:2,Math.floor(cores/2)||1)):1,rawBytes:(fast?64:24)*1024*1024,stageBytes:(fast?48:16)*1024*1024,processedBytes:(fast?40:16)*1024*1024}};
