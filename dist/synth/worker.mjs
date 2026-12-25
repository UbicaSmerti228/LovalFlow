import * as ort from './ort/ort.wasm.min.mjs';
import {json,metaURL,synthesize,loadModel} from './engine.mjs';
ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths=new URL('./ort/',import.meta.url).href;
let data=null,cache=new Map(),timingCache=new Map(),busy=false;
const embed=async(name)=>new Float32Array(await fetch(new URL(name,metaURL)).then(r=>r.arrayBuffer()));
async function init(){if(data)return data;const [manifest,tokenMap,types,emb,varianceEmb,durEmb]=await Promise.all([json('manifest.json'),json('phonemes.json'),fetch(new URL('./symbols.json',import.meta.url)).then(r=>r.json()),embed('chiaki.emb'),embed('variance.emb'),embed('dur.emb')]);data={manifest,tokenMap,types,emb,varianceEmb,durEmb};return data}
self.onmessage=async e=>{const {id,notes,params,tracks,bankFile}=e.data;if(busy)return;busy=true;try{const d=await init(),timings={};const result=await synthesize({ort,notes,params,tracks,...d,cache,timingCache,onTiming:(id,d)=>timings[id]=d,modelLoader:(name,manifest,progress)=>loadModel(name,manifest,progress,bankFile),progress:(stage,progress)=>postMessage({id,stage,progress})});if(Array.isArray(result))postMessage({id,tracks:result,sampleRate:44100,timings},result.map(t=>t.audio.buffer));else postMessage({id,audio:result,sampleRate:44100,timings},[result.buffer])}catch(err){postMessage({id,error:err?.message||String(err)})}finally{busy=false}};
