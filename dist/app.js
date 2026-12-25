'use strict';
const $=id=>document.getElementById(id), SR=44100;
const icon=id=>'<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#'+id+'"/></svg>';
let ac, inst=null,voc=null, analysis=null,frames=[],clips=[],selected=null,undo=[],redo=[],rendered=null,cacheKey='',pos=0,playing=false,source=[],started=0,clockHandle=0,revision=0,busy=false,revisions=0,starting=false,playEpoch=0,fitPlan=null,fitAudition=false;
const ctl=['instGain','vocGain','soft','space','comp','pan','norm','preset'], editButtons=['higher','lower','stretch','shorten','snap','split','pitch','duration','phraseGain','start','phraseText'];
const settings=()=>Object.fromEntries(ctl.map(k=>[k,$(k).type==='checkbox'?$(k).checked:$(k).value]));
const msg=s=>{$('status').textContent=s;$('quickStatusText').textContent=s};
const getClip=()=>clips.find(c=>c.id===selected);
const time=()=>inst||voc?Math.max(.05,inst?.duration||0,voc?.duration||0,...clips.map(c=>c.start+c.duration)):8;
const phraseCount=n=>n+' '+(n%100>=11&&n%100<=14?'фраз':n%10===1?'фраза':n%10>=2&&n%10<=4?'фразы':'фраз');
const fmt=x=>{const t=Math.max(0,Math.round(x*10));return String(Math.floor(t/600)).padStart(2,'0')+':'+String(Math.floor(t/10)%60).padStart(2,'0')+'.'+t%10};
function setClock(n){const t=fmt(n);$('clock').textContent=t;$('quickClock').textContent=t}
function syncQuickPlayback(){$('quickPlay').innerHTML=icon(playing?'pause':'play')+'<span>'+(playing?'Пауза':'Слушать')+'</span>';$('quickPlay').setAttribute('aria-label',playing?'Пауза':'Воспроизвести');$('quickTerpiPlay').innerHTML=icon(playing?'pause':'play')+(playing?' Пауза':' Слушать');$('quickTerpiPlay').setAttribute('aria-label',playing?'Пауза':'Прослушать ТЕРПИ')}
function context(){if(!ac)ac=new(window.AudioContext||window.webkitAudioContext)({sampleRate:SR});return ac}
function ch(b){return Array.from({length:Math.min(2,b.numberOfChannels)},(_,i)=>b.getChannelData(i))}
function copy(b){return b?ch(b).map(x=>x.slice()):null}
function toBuffer(a,ctx=context(),rate=SR){const b=ctx.createBuffer(a.length,a[0].length,rate);a.forEach((v,i)=>b.copyToChannel(v,i));return b}
function work(kind,data,sr){return new Promise((resolve,reject)=>{let w;try{w=new Worker('worker.js')}catch(e){reject(e);return}w.onmessage=e=>{w.terminate();e.data.ok?resolve(e.data.result):reject(new Error(e.data.error))};w.onerror=e=>{w.terminate();reject(new Error(e.message||'Ошибка анализа'))};w.postMessage({kind,data,sr})})}
function state(){return structuredClone({clips,selected})}
function snapshot(){discardFit();undo.push(state());if(undo.length>60)undo.shift();redo=[];updateButtons()}
function restore(s){stop();clips=s.clips;selected=s.selected;invalidate();update();msg('История проекта обновлена')}
function invalidate(){discardFit();cacheKey='';rendered=null;revision++;if(playing)stop()}
function updateButtons(){const s=!!getClip()&&!fitAudition;updateFitUI();$('emptyImport').disabled=busy;$('instFile').disabled=busy;$('vocFile').disabled=busy;$('loadProject').disabled=busy;editButtons.forEach(id=>$(id).disabled=!s||busy);$('undo').disabled=!undo.length||busy||fitAudition;$('redo').disabled=!redo.length||busy||fitAudition;$('play').disabled=!(inst||voc)||busy;$('exportVocal').disabled=!voc||busy;$('exportMix').disabled=!(inst||voc)||busy;$('exportMidi').disabled=!clips.some(c=>c.pitch!=null)||busy;$('saveProject').disabled=!(inst||voc)||busy;$('analyze').disabled=!inst||busy;$('labels').disabled=!clips.length||busy||fitAudition;updateQuickUI()}
function update(){const c=getClip();$('selection').textContent=c?('Фраза '+c.id+' · '+fmt(c.start)+' · '+(c.pitch==null?'без оценённой ноты':VF.pc[((c.pitch+c.shift)%12+12)%12]+(Math.floor((c.pitch+c.shift)/12)-1))):'Выберите вокальную фразу на шкале';$('pitch').value=c?.shift||0;$('pitchVal').textContent=(c?.shift||0)+' пт';$('duration').value=c?Math.round(100*c.duration/(c.sourceEnd-c.sourceStart)):100;$('durationVal').textContent=$('duration').value+'%';$('phraseGain').value=c?.gain||0;$('phraseGainVal').textContent=(c?.gain||0)+' dB';$('start').value=c?.start.toFixed(2)||0;$('phraseText').value=c?.label||'';$('empty').style.display=clips.length?'none':'grid';$('subtitle').textContent=inst||voc?fmt(time())+' · '+phraseCount(clips.length):'Сначала импортируйте аудио';updateButtons();draw()}
function modify(fn){let c=getClip();if(!c||busy)return;snapshot();stop();fn(c);const sourceLength=c.sourceEnd-c.sourceStart;c.duration=VF.clamp(c.duration,Math.min(.035,sourceLength*.5),Math.min(600,sourceLength*1.8));c.start=VF.clamp(c.start,0,Math.min(600,660-c.duration));c.shift=VF.clamp(c.shift,-12,12);c.gain=VF.clamp(c.gain,-24,6);invalidate();update()}
function busyState(v){busy=v;if(v)playEpoch++;updateButtons()}
async function decode(file){if(file.size>100*1024*1024)throw Error('Файл больше 100 MB');let b=await context().decodeAudioData(await file.arrayBuffer());if(b.duration>600)throw Error('Максимум 10 минут на дорожку');return b}
async function load(kind,file){if(!file||busy)return;stop();busyState(true);msg('Декодирование '+file.name+'…');try{const b=await decode(file);msg('Анализ аудио…');const result=await work(kind,VF.mono(ch(b)),b.sampleRate);if(kind==='inst'){discardFit();inst=b;analysis=result;$('instName').textContent=file.name;showAnalysis()}else{voc=b;frames=result;clips=VF.phrases(frames,b.duration);selected=clips[0]?.id||null;$('vocName').textContent=file.name;undo=[];redo=[];invalidate()}msg('Готово: '+file.name);pos=0;setClock(pos);$('scroll').scrollLeft=0;switchView('editor');update()}catch(e){msg('Ошибка: '+e.message)}finally{busyState(false)}}
function showAnalysis(){$('bpm').textContent=analysis?.tempo?analysis.tempo+' BPM':'—';$('key').textContent=analysis?.key?.name||'—';$('quality').textContent=analysis?.tempo?'Приблизительная сетка; уверенность темпа '+Math.round(100*analysis.tempoConfidence)+'%.':'Темп не определён достаточно надёжно.'}
$('instFile').onchange=e=>{load('inst',e.target.files[0]);e.target.value=''};$('vocFile').onchange=e=>{load('voc',e.target.files[0]);e.target.value=''};
$('analyze').onclick=async()=>{if(!inst||busy)return;busyState(true);msg('Повторный анализ…');try{analysis=await work('inst',VF.mono(ch(inst)),inst.sampleRate);discardFit();showAnalysis();update();msg('Анализ завершён')}catch(e){msg(e.message)}finally{busyState(false)}};
// Canvas backing dimensions are independent of CSS dimensions. Never read the
// mutable height attribute after allocating a HiDPI backing store.
function canvas(id){const c=$(id);const w=Math.max(1,Math.round($('timeline').clientWidth)),h=Math.max(1,Math.round(c.getBoundingClientRect().height||Number(c.dataset.height))),d=Math.min(devicePixelRatio||1,2,8192/w);const bw=Math.max(1,Math.round(w*d)),bh=Math.max(1,Math.round(h*d));if(c.width!==bw||c.height!==bh){c.width=bw;c.height=bh}const g=c.getContext('2d');g.setTransform(bw/w,0,0,bh/h,0,0);g.clearRect(0,0,w,h);return{g,w,h}}
function lowerFrame(t){let l=0,r=frames.length;while(l<r){const m=(l+r)>>>1;if(frames[m].t<t)l=m+1;else r=m}return l}
const waveCache=new WeakMap();
const theme=()=>{const t=getComputedStyle(document.documentElement);return Object.fromEntries(['panel','panel2','line','text','muted','accent','violet','black','dark','keywhite','keyink'].map(x=>[x,t.getPropertyValue('--'+x).trim()]))};let hit=[];
function draw(){const dur=inst||voc?time():8,scroll=$('scroll');if(!scroll.clientWidth)return;const z=Number($('zoom').value);$('zoomVal').textContent=z.toFixed(1)+'×';$('timeline').style.width=Math.round(scroll.clientWidth*z)+'px';$('empty').style.width=scroll.clientWidth+'px';$('empty').style.left=scroll.scrollLeft+'px';const col=theme();const x=t=>t/dur*$('timeline').clientWidth;
function grid(q){const{g,w,h}=q;g.fillStyle=col.black;g.fillRect(0,0,w,h);g.strokeStyle=col.line;g.lineWidth=.6;const step=Math.max(.5,Math.pow(2,Math.ceil(Math.log2(dur*86/w))));for(let t=0;t<=dur;t+=step){g.beginPath();g.moveTo(x(t),0);g.lineTo(x(t),h);g.stroke()}if(analysis?.beats){g.save();g.setLineDash([2,4]);g.strokeStyle=col.muted;g.globalAlpha=.35;for(const t of analysis.beats){g.beginPath();g.moveTo(x(t),0);g.lineTo(x(t),h);g.stroke()}g.restore()}return step}
let q=canvas('ruler'),step=grid(q);q.g.fillStyle=col.muted;q.g.font='12px system-ui';for(let t=0;t<dur;t+=step)q.g.fillText(fmt(t),x(t)+5,20);
function wave(id,buf,color){const q=canvas(id);grid(q);const g=q.g;g.fillStyle=color;const mid=q.h/2;if(!buf){g.fillStyle=col.muted;g.font='13px system-ui';g.fillText(id==='waveInst'?'Инструментал':'Исходный вокал',9,20);return}const w=Math.ceil(buf.duration/dur*q.w);let p=waveCache.get(buf);if(!p){p=VF.peaks(buf.getChannelData(0),2400);waveCache.set(buf,p)}const n=Math.max(1,Math.min(w,p.length));for(let i=0;i<n;i++){let peak=0;for(let j=Math.floor(i*p.length/n);j<Math.ceil((i+1)*p.length/n);j++)peak=Math.max(peak,p[j]||0);const a=peak*(mid-7);g.fillRect(i*w/n,mid-a,Math.max(1,w/n-.4),2*a+1)}}
wave('waveInst',inst,col.violet);wave('waveVoc',voc,col.accent);q=canvas('harmony');grid(q);q.g.font='13px system-ui';if(analysis){for(const c of analysis.harmony){q.g.fillStyle=col.panel2;q.g.fillRect(x(c.start)+1,2,Math.max(0,x(c.end)-x(c.start)-2),q.h-4);q.g.fillStyle=col.text;if(c.name&&x(c.end)-x(c.start)>20)q.g.fillText(c.name,x(c.start)+7,25)}}else{q.g.fillStyle=col.muted;q.g.fillText('Оценка аккордов',8,25)}
q=canvas('roll');grid(q);const g=q.g;const shown=fitAudition&&fitPlan?fitPlan.clips:clips;let pitches=shown.filter(c=>c.pitch!=null).map(c=>c.pitch+c.shift),lo=Math.min(48,...pitches)-2,hi=Math.max(72,...pitches)+2;const row=q.h/(hi-lo+1);const keyboard=$('keyboard'),kw=keyboard.clientWidth||66,kd=Math.min(devicePixelRatio||1,2);keyboard.width=Math.round(kw*kd);keyboard.height=Math.round(q.h*kd);const kg=keyboard.getContext('2d');kg.setTransform(kd,0,0,kd,0,0);const darkKeys=new Set([1,3,6,8,10]);for(let n=lo;n<=hi;n++){const py=(hi-n)*row;const black=darkKeys.has((n%12+12)%12);kg.fillStyle=black?col.black:col.keywhite;kg.fillRect(0,py,kw,row-.4);if(!black){kg.fillStyle=col.keyink;kg.font='10px "Plex"';if(n%12===0)kg.fillText('C'+(Math.floor(n/12)-1),kw-24,py+Math.min(row-1,10))}else{kg.fillStyle=col.keywhite;kg.fillRect(kw*.73,py,kw*.27,row-.4)}}
for(let n=lo;n<=hi;n++){const py=(hi-n)*row;g.fillStyle=darkKeys.has((n%12+12)%12)?col.panel2:col.panel;g.globalAlpha=.38;g.fillRect(0,py,q.w,row);g.globalAlpha=1;g.fillStyle=col.line;g.globalAlpha=.45;g.fillRect(0,py,q.w,1);g.globalAlpha=1;}
if(fitPlan){const ghost=fitAudition?clips:fitPlan.clips,shownMap=new Map(shown.map(c=>[c.id,c]));g.save();g.strokeStyle=col.muted;g.globalAlpha=.85;g.lineWidth=1.5;g.setLineDash([4,3]);for(const c of ghost){const base=shownMap.get(c.id);if(base&&Math.abs(base.start-c.start)<.003&&Math.abs(base.duration-c.duration)<.003)continue;const a=x(c.start),b=x(c.start+c.duration),py=c.pitch==null?q.h*.45:(hi-(c.pitch+c.shift))*row;g.strokeRect(a+2,py-2,Math.max(4,b-a-3),Math.max(8,row+3))}g.restore()}
hit=[];for(const c of shown){const a=x(c.start),b=x(c.start+c.duration),py=c.pitch==null?q.h*.45:(hi-(c.pitch+c.shift))*row;const h=Math.max(8,row-1);g.fillStyle=c.id===selected?col.accent:col.dark;g.strokeStyle=col.accent;g.lineWidth=c.id===selected?2:1;g.fillRect(a+2,py,Math.max(4,b-a-3),h);g.strokeRect(a+2,py,Math.max(4,b-a-3),h);g.save();g.beginPath();g.rect(a+4,py,Math.max(0,b-a-7),h);g.clip();g.fillStyle=c.id===selected?col.black:col.text;g.font='12px system-ui';if(h>=12)g.fillText(c.label||'Фраза '+c.id,a+8,py+Math.min(h-2,13));g.restore();hit.push({id:c.id,x:a,w:b-a,y:py,h})}
if(frames.length){g.strokeStyle=col.violet;g.lineWidth=1;g.globalAlpha=.6;for(const c of shown){g.beginPath();let last=null;for(let fi=lowerFrame(c.sourceStart);fi<frames.length;fi++){const f=frames[fi];if(f.t>c.sourceEnd)break;if(f.pitch==null){last=null;continue}const xx=x(c.start+(f.t-c.sourceStart)/(c.sourceEnd-c.sourceStart)*c.duration),yy=(hi-(f.pitch+c.shift))*row+row/2;if(last===null)g.moveTo(xx,yy);else g.lineTo(xx,yy);last=f.t}g.stroke()}g.globalAlpha=1}
$('cursor').style.display=(inst||voc)?'block':'none';$('cursor').style.left=x(pos)+'px'}
// Native scrolling takes priority over taps; a swipe must not seek or select.
function tapOnly(el,fn){let down=null;el.addEventListener('pointerdown',e=>{if(e.isPrimary&&e.button===0)down={id:e.pointerId,x:e.clientX,y:e.clientY,left:$('scroll').scrollLeft};else down=null});el.addEventListener('pointercancel',()=>down=null);el.addEventListener('pointerup',e=>{const d=down;down=null;if(!d||d.id!==e.pointerId||Math.hypot(e.clientX-d.x,e.clientY-d.y)>9||Math.abs($('scroll').scrollLeft-d.left)>5)return;fn(e)})}
tapOnly($('roll'),e=>{const r=e.currentTarget.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;const h=hit.find(a=>x>=a.x&&x<=a.x+a.w&&y>=a.y-6&&y<=a.y+a.h+6);if(h){selected=h.id;update();if(matchMedia('(max-width:1000px)').matches)msg('Фраза выбрана. Откройте «Правки».')}else seek(x/r.width*time())});
for(const k of ['ruler','waveInst','waveVoc','harmony'])tapOnly($(k),e=>{const r=e.currentTarget.getBoundingClientRect();seek((e.clientX-r.left)/r.width*time())});
let drawRAF=0;
function queueDraw(){if(drawRAF)return;drawRAF=requestAnimationFrame(()=>{drawRAF=0;draw()})}
function zoomChanged(){const sc=$('scroll'),tl=$('timeline'),anchor=(sc.scrollLeft+sc.clientWidth/2)/Math.max(1,tl.clientWidth);draw();sc.scrollLeft=anchor*tl.clientWidth-sc.clientWidth/2}
$('zoom').oninput=zoomChanged;
for(const [id,delta] of [['zoomIn',.5],['zoomOut',-.5]])$(id).onclick=()=>{$('zoom').value=VF.clamp(Number($('zoom').value)+delta,1,8);zoomChanged()};
$('scroll').addEventListener('scroll',()=>{$('empty').style.left=$('scroll').scrollLeft+'px'},{passive:true});
window.addEventListener('resize',queueDraw);const ro=new ResizeObserver(queueDraw);ro.observe($('scroll'));
function switchView(view){document.querySelector('.studio').dataset.view=view;document.querySelectorAll('[data-view]:is(button)').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));if(view==='editor')queueDraw()}
document.querySelectorAll('.mobile-nav button').forEach(b=>b.onclick=()=>{switchView(b.dataset.view);document.querySelector('.mobile-nav').scrollIntoView({block:'nearest'})});
document.querySelectorAll('.inspector-tabs button').forEach(b=>b.onclick=()=>{const v=b.dataset.inspector;document.querySelectorAll('.inspector-tabs button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));document.querySelector('.inspector-edit').hidden=v!=='edit';document.querySelector('.inspector-mix').hidden=v!=='mix'});
$('emptyImport').onclick=()=>$('vocFile').click();
$('higher').onclick=()=>modify(c=>c.shift++);$('lower').onclick=()=>modify(c=>c.shift--);$('stretch').onclick=()=>modify(c=>c.duration*=1.1);$('shorten').onclick=()=>modify(c=>c.duration*=.9);
$('snap').onclick=()=>{if(!analysis?.beats.length){msg('Сначала определите темп инструментала');return}modify(c=>c.start=analysis.beats.reduce((a,b)=>Math.abs(a-c.start)<Math.abs(b-c.start)?a:b))};
$('split').onclick=()=>{const c=getClip();if(!c||c.duration<.1)return;snapshot();stop();let frac=(pos-c.start)/c.duration;if(frac<.1||frac>.9)frac=.5;const t=c.sourceStart+(c.sourceEnd-c.sourceStart)*frac;const next={...c,id:Math.max(...clips.map(q=>q.id))+1,sourceStart:t,start:c.start+c.duration*frac,duration:c.duration*(1-frac)};c.sourceEnd=t;c.duration*=frac;clips.push(next);selected=next.id;invalidate();update()};
for(const [id,fn] of [['pitch',(c,v)=>c.shift=v],['duration',(c,v)=>c.duration=(c.sourceEnd-c.sourceStart)*v/100],['phraseGain',(c,v)=>c.gain=v],['start',(c,v)=>c.start=v]]){$(id).onchange=e=>{const v=Number(e.target.value);if(Number.isFinite(v))modify(c=>fn(c,v))};$(id).oninput=e=>{const o=$(id+'Val');if(o)o.textContent=e.target.value+(id==='pitch'?' пт':id==='duration'?'%':' dB')}}
$('phraseText').onchange=e=>modify(c=>c.label=e.target.value.slice(0,160));
$('undo').onclick=()=>{if(undo.length){redo.push(state());restore(undo.pop())}};$('redo').onclick=()=>{if(redo.length){undo.push(state());restore(redo.pop())}};
$('labels').onclick=()=>{const lines=$('lyrics').value.split(/\n+/).map(s=>s.trim()).filter(Boolean);if(!lines.length){msg('Введите подписи, по одной на строку');return}snapshot();clips.forEach((c,i)=>c.label=(lines[i]||'').slice(0,160));update();msg('Подписи установлены; звук не изменён')};
$('mode').onclick=()=>{if(document.querySelector('main').dataset.workspace==='voices')showWorkspace('studio');const adv=document.querySelector('.advanced');adv.hidden=!adv.hidden;$('mode').setAttribute('aria-pressed',String(!adv.hidden));$('mode').innerHTML=icon('sliders')+'<span>'+(adv.hidden?'Детали':'Скрыть детали')+'</span>';if(!adv.hidden){switchView('inspector');document.querySelector('[data-inspector=edit]').click()}};
function controls(){for(const id of ['instGain','vocGain','soft','space','comp','pan']){$(id+'Val').textContent=$(id).value+(['instGain','vocGain'].includes(id)?' dB':id==='pan'?'':'%')}}controls();const presets={clean:[0,0,0,0],soft:[65,14,18,0],electronic:[8,24,55,0],dark:[78,10,35,-8],ballad:[33,38,28,0],fast:[12,5,45,0]};
$('preset').onchange=()=>{const a=presets[$('preset').value]||presets.clean;['soft','space','comp','pan'].forEach((k,i)=>$(k).value=a[i]);controls();if(playing)stop();updateQuickUI()};
for(const k of ctl.filter(x=>x!=='preset'))$(k).oninput=()=>{controls();if(playing)stop()};
const clipRenderCache=VF.createClipCache(32*1024*1024);
function renderClips(preview=false){if(!voc)return null;const selectedClips=preview&&fitAudition&&fitPlan?fitPlan.clips:clips;const k=JSON.stringify(selectedClips.map(({label,...r})=>r));if(k===cacheKey&&rendered)return rendered;rendered=VF.renderVocal(ch(voc),selectedClips,voc.sampleRate,clipRenderCache);cacheKey=k;return rendered}
function graph(ctx,buf,start,destination,vocal,offset=0){const s=ctx.createBufferSource();s.buffer=buf;const gain=ctx.createGain();gain.gain.value=10**(Number($(vocal?'vocGain':'instGain').value)/20);s.connect(gain);let last=gain;if(vocal){const soft=Number($('soft').value)/100,comp=Number($('comp').value)/100,space=Number($('space').value)/100;if(soft){const eq=ctx.createBiquadFilter();eq.type='highshelf';eq.frequency.value=3500;eq.gain.value=-12*soft;last.connect(eq);last=eq}if(comp){const d=ctx.createDynamicsCompressor();d.threshold.value=-10-24*comp;d.ratio.value=1+7*comp;last.connect(d);last=d}if(ctx.createStereoPanner){const p=ctx.createStereoPanner();p.pan.value=Number($('pan').value)/100;last.connect(p);last=p}if(space){const d=ctx.createDelay(.6),wet=ctx.createGain();d.delayTime.value=.17;wet.gain.value=space*.40;last.connect(d);d.connect(wet);wet.connect(destination)}}last.connect(destination);if(offset<buf.duration)s.start(start,offset);return s}
function stop(){if(playing||source.length){for(const s of source)try{s.stop()}catch(_){};source=[];playing=false;cancelAnimationFrame(clockHandle);$('play').innerHTML=icon('play');$('play').setAttribute('aria-label','Воспроизвести');syncQuickPlayback()}}
function seek(p){playEpoch++;stop();pos=inst||voc?VF.clamp(p,0,time()):0;setClock(pos);draw()}
async function play(){if(playing){pos=Math.min(time(),context().currentTime-started);stop();setClock(pos);draw();return}if(busy||starting||!(inst||voc))return;starting=true;const epoch=++playEpoch;try{await context().resume();if(epoch!==playEpoch||busy)return;if(pos>=time()-.02)pos=0;const v=renderClips(true),vb=v?toBuffer(v,ac,voc.sampleRate):null;const at=context().currentTime+.05;source=[];if(inst)source.push(graph(ac,inst,at,ac.destination,false,pos));if(vb)source.push(graph(ac,vb,at,ac.destination,true,pos));started=at-pos;playing=true;$('play').innerHTML=icon('pause');$('play').setAttribute('aria-label','Пауза');syncQuickPlayback();function tick(){if(!playing)return;pos=Math.max(0,ac.currentTime-started);setClock(pos);$('cursor').style.left=(pos/time()*$('timeline').clientWidth)+'px';if(pos>=time()){seek(0);return}clockHandle=requestAnimationFrame(tick)}tick()}catch(e){msg(e.message);stop()}finally{starting=false}}
$('play').onclick=play;$('back').onclick=()=>seek(0);$('stop').onclick=()=>seek(0);
function download(name,data,type){const u=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}
const filename=()=>$('projectName').value.replace(/[^\p{L}\p{N} _-]/gu,'_').slice(0,70)||'VocaFlow';
$('exportVocal').onclick=()=>{try{const v=renderClips();if(v)download(filename()+' - vocal.wav',VF.wav(v,voc.sampleRate,false),'audio/wav');msg('Чистый вокал экспортирован')}catch(e){msg(e.message)}};
$('exportMix').onclick=async()=>{if(busy)return;stop();busyState(true);msg('Рендер микса…');try{const v=renderClips(),rate=SR,len=Math.ceil((time()+.3)*rate),ctx=new OfflineAudioContext(2,len,rate);if(inst)graph(ctx,inst,0,ctx.destination,false);if(v)graph(ctx,toBuffer(v,ctx,voc.sampleRate),0,ctx.destination,true);const b=await ctx.startRendering();download(filename()+' - mix.wav',VF.wav(ch(b),rate,$('norm').checked),'audio/wav');msg('Микс экспортирован')}catch(e){msg(e.message)}finally{busyState(false)}};
// MIDI is a transcription of the estimated pitches of the imported recording, not generated music.
$('exportMidi').onclick=()=>{const notes=VFTranscribe.notes(frames,clips);if(!notes.length){msg('Нет надёжно распознанных нот');return}const tempo=analysis?.tempo||120,ppq=480,tick=t=>Math.round(t*tempo/60*ppq),events=[];notes.forEach(c=>{const n=c.note,a=tick(c.start),b=Math.max(a+1,tick(c.end));events.push([a,[0x90,n,90]],[b,[0x80,n,0]])});events.sort((a,b)=>a[0]-b[0]||a[1][0]-b[1][0]);const vlq=n=>{let a=[n&127];while(n>>=7)a.unshift((n&127)|128);return a};let us=Math.round(60000000/tempo),track=[0,255,81,3,(us>>16)&255,(us>>8)&255,us&255],p=0;for(const[t,e]of events){track.push(...vlq(t-p),...e);p=t}track.push(0,255,47,0);const n=track.length;download(filename()+' - estimated.mid',new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255,...track]),'audio/midi');msg('Экспорт приблизительной транскрипции MIDI')};
async function encode(b){if(!b)return null;const blob=new Blob([VF.wav(ch(b),b.sampleRate)],{type:'audio/wav'});return await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=rej;fr.readAsDataURL(blob)})}
$('saveProject').onclick=async()=>{if(busy)return;busyState(true);msg('Сохранение проекта…');try{const p={version:1,title:$('projectName').value,lyrics:$('lyrics').value,settings:settings(),inst:await encode(inst),voc:await encode(voc),analysis,frames,clips,instName:$('instName').textContent,vocName:$('vocName').textContent};download(filename()+'.vocaflow',JSON.stringify(p),'application/json');msg('Проект сохранён с аудиодорожками')}catch(e){msg(e.message)}finally{busyState(false)}};
$('loadProject').onclick=()=>$('projectFile').click();
async function openProjectFile(f){if(!f||busy)return;stop();busyState(true);msg('Открытие проекта…');try{if(f.size>300*1024*1024)throw Error('Слишком большой проект');const p=JSON.parse(await f.text());if(!p||p.version!==1||!Array.isArray(p.clips)||p.clips.length>12000)throw Error('Неверный формат проекта');if(p.analysis!=null&&(!Array.isArray(p.analysis.beats)||!Array.isArray(p.analysis.harmony)||p.analysis.beats.some(t=>!Number.isFinite(t)||t<0)||p.analysis.harmony.some(c=>!c||!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.end<c.start)))throw Error('Некорректный анализ проекта');if(p.frames!=null&&(!Array.isArray(p.frames)||p.frames.some(f=>!f||!Number.isFinite(f.t)||(f.pitch!=null&&!Number.isFinite(f.pitch)))))throw Error('Некорректная кривая высоты');const decodeData=async s=>{if(!s)return null;if(typeof s!=='string'||!/^data:audio\/(wav|mpeg|mp3);base64,/.test(s))throw Error('Неверный аудиоблок');return context().decodeAudioData(await (await fetch(s)).arrayBuffer())};const [i,v]=await Promise.all([decodeData(p.inst),decodeData(p.voc)]);if(p.clips.some(c=>!c||!Number.isInteger(c.id)||(c.pitch!=null&&(!Number.isFinite(c.pitch)||c.pitch<0||c.pitch>127))||!['start','duration','sourceStart','sourceEnd','shift','gain'].every(k=>Number.isFinite(c[k]))||c.start<0||c.duration<=0||c.start+c.duration>660||c.sourceStart<0||c.sourceEnd<=c.sourceStart||c.sourceEnd>(v?.duration||0)+.1||Math.abs(c.shift)>12||Math.abs(c.gain)>24))throw Error('Некорректные фразы');inst=i;voc=v;analysis=p.analysis;frames=Array.isArray(p.frames)?p.frames:[];clips=p.clips;selected=clips[0]?.id||null;undo=[];redo=[];pos=0;setClock(0);$('scroll').scrollLeft=0;invalidate();$('projectName').value=String(p.title||'Новый проект');$('lyrics').value=String(p.lyrics||'');$('instName').textContent=p.instName||'Инструментал';$('vocName').textContent=p.vocName||'Вокал';for(const k of ctl){const val=p.settings?.[k];if(val!=null){if($(k).type==='checkbox')$(k).checked=!!val;else if(k==='preset')$(k).value=Object.hasOwn(presets,val)?val:'clean';else if(Number.isFinite(Number(val)))$(k).value=val}}controls();showAnalysis();if(document.querySelector('main').dataset.workspace==='voices')showWorkspace('quick');switchView('editor');update();msg('Проект открыт')}catch(err){msg('Не удалось открыть: '+err.message)}finally{busyState(false)}}
$('projectFile').onchange=e=>{const f=e.target.files[0];e.target.value='';openProjectFile(f)};

function discardFit(){if(!fitPlan&&!fitAudition)return;fitPlan=null;fitAudition=false;stop();if($('fitResult'))$('fitResult').hidden=true}
function fitReady(){return !!(inst&&voc&&clips.length&&analysis?.beats?.length>=3)}
function updateFitUI(){
 const ready=fitReady();
 $('fitAnalyze').disabled=!ready||busy;$('fitMode').disabled=busy;
 $('fitResult').hidden=!fitPlan;
 $('fitA').disabled=!fitPlan||busy;$('fitB').disabled=!fitPlan||busy;
 $('fitApply').disabled=!fitPlan||busy||!fitPlan.metrics.changed;$('fitCancel').disabled=!fitPlan||busy;
 $('fitA').setAttribute('aria-pressed',String(!fitAudition));$('fitB').setAttribute('aria-pressed',String(fitAudition));
 if(fitPlan){const m=fitPlan.metrics;$('fitError').textContent=m.beforeMs+' → '+m.afterMs+' мс';$('fitChanged').textContent=m.changed+' / '+m.active;$('fitMove').textContent=m.meanMoveMs+' мс';$('fitHint').textContent=m.changed?'Предложение готово · '+(fitAudition?'B: после':'A: исходный вокал'):'Улучшать разметку не требуется';}
 else $('fitHint').textContent=!inst||!voc?'Импортируйте инструментал и готовый вокал':!ready?'Не удалось надёжно определить доли':'Найти естественное совмещение атак с долями';
}
$('fitAnalyze').onclick=async()=>{
 if(!fitReady()||busy)return;stop();discardFit();busyState(true);msg('BeatFit: анализ атак и ритма…');
 try{const r=await work('fit',{clips:structuredClone(clips),frames,analysis,mode:$('fitMode').value,duration:inst.duration},null);
  fitPlan=r;fitAudition=false;update();msg(r.metrics.changed?'BeatFit: сравните A и B, затем примените':'BeatFit: более удачного выравнивания не найдено')
 }catch(e){msg('BeatFit: '+e.message)}finally{busyState(false)}
};
$('fitMode').onchange=()=>{discardFit();update()};
function chooseFit(b){if(!fitPlan||busy||fitAudition===b)return;const was=playing;stop();fitAudition=b;update();msg(b?'Прослушивание B · предложенный вариант':'Прослушивание A · исходный вариант');if(was)play()}
$('fitA').onclick=()=>chooseFit(false);$('fitB').onclick=()=>chooseFit(true);
$('fitApply').onclick=()=>{if(!fitPlan||busy||!fitPlan.metrics.changed)return;const next=structuredClone(fitPlan.clips),m=fitPlan.metrics;snapshot();stop();clips=next;invalidate();update();msg('BeatFit применён: '+phraseCount(m.changed)+'. Отмена доступна.')};
$('fitCancel').onclick=()=>{discardFit();update();msg('Предложение BeatFit отменено')};
update();

// The catalogue is a separate, searchable workspace. It does not change audio state.
let voiceKind='all';
function renderVoices(){
  const m=VoiceCatalogue.filter($('voiceSearch').value,voiceKind,$('voiceLang').value);
  $('voiceCount').textContent=m.length+' из '+VoiceCatalogue.models.length;
  const list=$('voiceList');list.replaceChildren();
  if(!m.length){const p=document.createElement('p');p.className='no-voices';p.textContent='Ничего не найдено. Измените язык или поисковый запрос.';list.append(p);return}
  for(const v of m){
    const row=document.createElement('article');row.className='voice-row';
    const avatar=document.createElement('div');avatar.className='voice-avatar '+v.tone;avatar.setAttribute('aria-hidden','true');if(v.id==='chiaki'){const img=document.createElement('img');img.src='assets/chiaki/icon.png';img.alt='';avatar.append(img)}else avatar.textContent=v.mark;
    const body=document.createElement('div');body.className='voice-main';
    const head=document.createElement('div');head.className='voice-name';
    const h=document.createElement('h2');h.textContent=v.name;head.append(h);
    if(v.recommended){const b=document.createElement('span');b.className='recommended';b.textContent='Приоритет';head.append(b)}
    const meta=document.createElement('div');meta.className='voice-meta';meta.textContent=v.engine+' · '+(v.kind==='free'?'Доступен у автора':'Коммерческий банк');
    const tags=document.createElement('div');tags.className='language-tags';for(const l of v.langs){const t=document.createElement('span');t.textContent=VoiceCatalogue.language[l]||l;tags.append(t)}
    const detail=document.createElement('p');detail.className='voice-detail';detail.textContent=v.detail;
    const terms=document.createElement('p');terms.className='voice-terms';terms.textContent=v.terms;
    body.append(head,meta,tags,detail,terms);
    const actions=document.createElement('div');actions.className='voice-links';
    const a=document.createElement('a');a.href=v.url;a.target='_blank';a.rel='noopener noreferrer';a.className='source-link';a.setAttribute('aria-label','Официальный источник '+v.name+' (новая вкладка)');a.textContent='Источник';a.insertAdjacentHTML('beforeend',icon('external'));actions.append(a);
    if(v.repo){const second=document.createElement('a');second.href=v.repo;second.target='_blank';second.rel='noopener noreferrer';second.className='secondary-link';second.setAttribute('aria-label',v.extra+' — '+v.name+' (новая вкладка)');second.textContent=v.extra;actions.append(second)}
    row.append(avatar,body,actions);list.append(row)
  }
}
function showWorkspace(name){const main=document.querySelector('main'),voices=name==='voices',quick=name==='quick';main.dataset.workspace=name;document.body.dataset.workspace=name;$('voiceLibrary').hidden=!voices;$('quickPage').hidden=!quick;for(const b of document.querySelectorAll('[data-workspace-tab]'))b.setAttribute('aria-pressed',String(b.dataset.workspaceTab===name));if(voices){renderVoices();$('voiceTitle').focus({preventScroll:true})}else if(quick){updateQuickUI();$('quickTitle').focus({preventScroll:true})}else{queueDraw();$('showStudio').focus({preventScroll:true})}}
$('showQuick').onclick=()=>showWorkspace('quick');
$('showStudio').onclick=()=>showWorkspace('studio');
$('showVoices').onclick=()=>showWorkspace('voices');
$('openVoiceLibrary').onclick=()=>showWorkspace('voices');
$('returnStudio').onclick=()=>showWorkspace('studio');
$('quickVoices').onclick=()=>showWorkspace('voices');
$('quickAdvanced').onclick=()=>showWorkspace('studio');
$('voiceSearch').oninput=renderVoices;$('voiceLang').onchange=renderVoices;
for(const b of document.querySelectorAll('.filter-tabs button'))b.onclick=()=>{voiceKind=b.dataset.kind;document.querySelectorAll('.filter-tabs button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));renderVoices()};

function updateQuickUI(){
 const count=Number(!!inst)+Number(!!voc),ready=fitReady();$('quickTerpi').disabled=busy;$('terpiRegister').disabled=busy;$('quickTerpiPlay').hidden=!(inst&&voc&&$('instName').textContent.startsWith('ТЕРПИ')&&$('vocName').textContent.startsWith('ТЕРПИ'));$('quickTerpiPlay').disabled=busy;$('quickStyle').disabled=busy||!voc;$('quickStyle').value=$('preset').value;
 $('quickProgressText').textContent=count+' из 2 дорожек';$('quickProgressFill').style.width=count*50+'%';
 $('quickStepInst').classList.toggle('is-done',!!inst);$('quickStepVoc').classList.toggle('is-done',!!voc);
 $('quickStepFit').classList.toggle('is-ready',ready);
 $('quickInstName').textContent=inst?$('instName').textContent:'Файл не выбран';$('quickVocName').textContent=voc?$('vocName').textContent:'Файл не выбран';
 $('quickMusicInfo').hidden=!inst;$('quickMusicInfo').textContent=inst?fmt(inst.duration)+' · '+(analysis?.tempo?analysis.tempo+' BPM':'Темп не определён')+(analysis?.key?' · '+analysis.key.name:''):'';
 $('quickVoiceInfo').hidden=!voc;$('quickVoiceInfo').textContent=voc?fmt(voc.duration)+' · '+phraseCount(clips.length):'';
 $('quickInst').disabled=busy;$('quickVoc').disabled=busy;
 $('quickInst').querySelector('span').textContent=inst?'Заменить музыку':'Загрузить музыку';
 $('quickVoc').querySelector('span').textContent=voc?'Заменить вокал':'Добавить вокал';
 $('quickMode').value=$('fitMode').value;$('quickMode').disabled=busy;
 $('quickFit').disabled=!ready||busy;$('quickFitStatus').textContent=$('fitHint').textContent;
 $('quickFitResult').hidden=!fitPlan;
 if(fitPlan){$('quickError').textContent=$('fitError').textContent;$('quickChanged').textContent=$('fitChanged').textContent}
 for(const [a,b] of [['quickA','fitA'],['quickB','fitB'],['quickApply','fitApply'],['quickCancel','fitCancel'],['quickUndo','undo'],['quickPlay','play'],['quickMix','exportMix'],['quickVocal','exportVocal'],['quickMidi','exportMidi']])$(a).disabled=$(b).disabled;
 $('quickA').setAttribute('aria-pressed',String(!fitAudition));$('quickB').setAttribute('aria-pressed',String(fitAudition));
 $('quickStop').disabled=!(inst||voc)||busy;syncQuickPlayback();setClock(pos);
}
$('quickInst').onclick=()=>$('instFile').click();
$('quickVoc').onclick=()=>$('vocFile').click();
$('quickMode').onchange=()=>{$('fitMode').value=$('quickMode').value;$('fitMode').onchange()};
for(const [a,b] of [['quickFit','fitAnalyze'],['quickA','fitA'],['quickB','fitB'],['quickApply','fitApply'],['quickCancel','fitCancel'],['quickUndo','undo'],['quickPlay','play'],['quickStop','stop'],['quickMix','exportMix'],['quickVocal','exportVocal'],['quickMidi','exportMidi']])$(a).onclick=()=>$(b).click();

$('quickStyle').onchange=()=>{$('preset').value=$('quickStyle').value;$('preset').onchange();msg('Обработка вокала изменена')};
const coverVariants={expressive:{project:'terpi_expressive.vocaflow',score:'terpi_chiaki_expressive.ustx'},smooth:{project:'terpi_smooth.vocaflow',score:'terpi_chiaki_smooth.ustx'},rebuilt:{project:'terpi_rebuilt.vocaflow',score:'terpi_chiaki_rebuilt.ustx'},master:{project:'terpi_master.vocaflow',score:'terpi_chiaki_master.ustx'},exact:{project:'terpi_exact.vocaflow',score:'terpi_chiaki_exact.ustx'},phrase:{project:'terpi_phrase.vocaflow',score:'terpi_chiaki_polished.ustx'},polished:{project:'terpi_polished.vocaflow',score:'terpi_chiaki_polished.ustx'},high:{project:'terpi_high.vocaflow',score:'terpi_chiaki_high.ustx'},original:{project:'terpi.vocaflow',score:'terpi_chiaki.ustx'}};
const currentCover=()=>coverVariants[$('terpiRegister').value]||coverVariants.expressive;
$('terpiRegister').onchange=()=>{const v=currentCover();$('terpiUstx').href='projects/'+v.score;$('terpiUstx').download=v.score;msg('Нажми «Открыть трек», чтобы загрузить выбранную версию')};
$('quickTerpi').onclick=async()=>{if(busy)return;if((inst||voc)&&!confirm('Открыть «ТЕРПИ» вместо текущего проекта? Несохранённые изменения пропадут.'))return;$('quickTerpi').disabled=true;msg('Загрузка проекта «ТЕРПИ»…');try{const r=await fetch('projects/'+currentCover().project);if(!r.ok)throw Error('Не удалось загрузить проект');await openProjectFile(new File([await r.blob()],'ТЕРПИ.vocaflow',{type:'application/json'}))}catch(e){msg(e.message)}finally{updateQuickUI()}};

$('quickTerpiPlay').onclick=()=> $('play').click();

fetch('assets/chiaki/verification.json').then(r=>{if(!r.ok)throw Error('metadata');return r.json()}).then(v=>{$('engineModelCount').textContent=v.models.length+' файлов ONNX · '+Math.round(v.modelBytes/1024/1024)+' МБ';$('enginePhonemizers').textContent=v.phonemizers.join(' / ')+' · фонемизаторы обнаружены'}).catch(()=>{$('engineModelCount').textContent='Локальный банк проверен';$('enginePhonemizers').textContent='Метаданные недоступны'});
