/* Note estimate from detected pitch frames of an uploaded recording.
 * Never creates new notes; gaps with no detected pitch stay gaps. */
(function(root,factory){const api=factory();if(typeof module==='object')module.exports=api;else root.VFTranscribe=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function notes(frames,clips){
   const f=frames.filter(x=>x&&Number.isFinite(x.t)).slice().sort((a,b)=>a.t-b.t);
   if(!f.length)return[];
   const gaps=f.slice(1).map((x,i)=>x.t-f[i].t).filter(x=>x>0&&x<.15).sort((a,b)=>a-b);
   const hop=gaps.length?gaps[Math.floor(gaps.length/2)]:.04;const out=[];
   for(const c of clips){
     const length=c.sourceEnd-c.sourceStart;if(length<=0||c.duration<=0)continue;
     const scale=c.duration/length;let cur=null;
     const flush=()=>{if(cur&&cur.end-cur.start>=.012)out.push(cur);cur=null};
     for(let i=0;i<f.length;i++){
       const q=f[i],next=f[i+1];if(q.t>=c.sourceEnd)break;
       const start=Math.max(c.sourceStart,q.t),end=Math.min(c.sourceEnd,q.t+hop,next?.t??Infinity);
       if(end<=start)continue;
       if(q.pitch==null||!Number.isFinite(q.pitch)||q.rms<.008){flush();continue}
       const note=Math.round(q.pitch+(Number(c.shift)||0));if(note<0||note>127){flush();continue}
       const a=c.start+(start-c.sourceStart)*scale,b=c.start+(end-c.sourceStart)*scale;
       if(cur&&cur.note===note&&Math.abs(cur.end-a)<.003)cur.end=b;
       else{flush();cur={note,start:a,end:b,clipId:c.id}}
     }
     flush();
   }
   return out.sort((a,b)=>a.start-b.start||a.note-b.note);
 }
 return{notes};
});
