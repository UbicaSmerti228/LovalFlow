import * as ort from './ort/ort.wasm.min.mjs';
import {json,metaURL,synthesize,loadModel} from './engine.mjs';
import {ByteCache,SessionPool,modePolicy} from './performance.mjs';
ort.env.wasm.wasmPaths=new URL('./ort/',import.meta.url).href;
let data=null,cache,rawCache,stageCache,timingCache=new Map(),sessionPool=null,busy=false,policy=null;
const embed=async(name)=>new Float32Array(await fetch(new URL(name,metaURL)).then(r=>r.arrayBuffer()));
async function init(){if(data)return data;const [manifest,tokenMap,types,emb,varianceEmb,durEmb]=await Promise.all([json('manifest.json'),json('phonemes.json'),fetch(new URL('./symbols.json',import.meta.url)).then(r=>r.json()),embed('chiaki.emb'),embed('variance.emb'),embed('dur.emb')]);data={manifest,tokenMap,types,emb,varianceEmb,durEmb};return data}
self.onmessage=async e=>{const {id,notes,params,tracks,bankFile,performanceMode='auto',mobile=false}=e.data;if(busy)return;busy=true;try{
 const config=modePolicy(performanceMode,navigator.deviceMemory,mobile,navigator.hardwareConcurrency,self.crossOriginIsolated);
 if(!policy){policy=config;ort.env.wasm.numThreads=config.threads;cache=new ByteCache(config.processedBytes,96);rawCache=new ByteCache(config.rawBytes,72);stageCache=new ByteCache(config.stageBytes,192);sessionPool=new SessionPool(config.retainNames)}
 const d=await init(),timings={},metrics={threads:policy.threads,retain:policy.retain,storage:{}};const result=await synthesize({ort,notes,params,tracks,...d,cache,rawCache,stageCache,timingCache,sessionPool,metrics,onTiming:(id,d)=>timings[id]=d,modelLoader:(name,manifest,progress)=>loadModel(name,manifest,progress,bankFile,fetch,(key,status)=>metrics.storage[key]=status),progress:(stage,progress)=>postMessage({id,stage,progress})});if(Array.isArray(result))postMessage({id,tracks:result,sampleRate:44100,timings,metrics},result.map(t=>t.audio.buffer));else postMessage({id,audio:result,sampleRate:44100,timings,metrics},[result.buffer]);
 }catch(err){await sessionPool?.clear();postMessage({id,error:err?.message||String(err)})}finally{busy=false}};
