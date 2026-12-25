// Standard MIDI Files (format 0/1, PPQ) to OpenUtau-style score descriptor.
// Only user-selected local files are parsed; no external music is downloaded.
export function parseMidi(input){
 const a=input instanceof Uint8Array?input:new Uint8Array(input),dv=new DataView(a.buffer,a.byteOffset,a.byteLength);let p=0,limit=a.length;
 if(a.length>16_000_000)throw Error('MIDI слишком большой');
 const need=n=>{if(p+n>limit)throw Error('Повреждённый MIDI')};
 const byte=()=>{need(1);return a[p++]},u16=()=>{need(2);const v=dv.getUint16(p);p+=2;return v},u32=()=>{need(4);const v=dv.getUint32(p);p+=4;return v},str=n=>{need(n);const s=String.fromCharCode(...a.subarray(p,p+n));p+=n;return s};
 const vlq=()=>{let x=0;for(let i=0;i<4;i++){const b=byte();x=x*128+(b&127);if(!(b&128))return x}throw Error('Повреждённый MIDI: VLQ')};
 if(str(4)!=='MThd')throw Error('Ожидается MIDI-файл .mid/.midi');const len=u32();if(len<6)throw Error('Повреждённый заголовок MIDI');const format=u16(),num=u16(),ppq=u16();if(format>1||num<1||num>100||!ppq||(ppq&0x8000))throw Error('Поддерживается MIDI 0/1 с обычными музыкальными тиками');need(len-6);p+=len-6;
 const tempos=[{position:0,bpm:120}],tracks=[],voice_parts=[];let totalNotes=0;
 const decoder=new TextDecoder('utf-8'),text=b=>decoder.decode(b).replace(/\0/g,'').trim();
 for(let ti=0;ti<num;ti++){limit=a.length;if(str(4)!=='MTrk')throw Error('MIDI: отсутствует MTrk');const size=u32(),end=p+size;if(end>a.length)throw Error('MIDI: неполная дорожка');limit=end;let tick=0,running=0,name='MIDI '+(ti+1),closed=false;const on=new Map(),notes=[],lyrics=new Map();
  while(p<end&&!closed){tick+=vlq();let status=byte(),data=null;if(status<128){if(!running)throw Error('MIDI: нет running status');data=status;status=running}if(status===255){const type=byte(),n=vlq();need(n);const b=a.subarray(p,p+n);p+=n;if(type===0x2f){closed=true;continue}if(type===0x51&&n===3){const us=b[0]*65536+b[1]*256+b[2];if(us>0)tempos.push({position:tick,bpm:60000000/us})}else if(type===3)name=text(b)||name;else if(type===5){const x=text(b).replace(/^[\\/]+/,'');if(x)lyrics.set(tick,x)}continue}
   if(status===0xf0||status===0xf7){const n=vlq();need(n);p+=n;running=0;continue}if(status>=0xf0)throw Error('MIDI: неизвестное системное событие');running=status;const kind=status&0xf0,ch=status&15,x=data??byte(),y=kind===0xc0||kind===0xd0?0:byte();if(x>=128||y>=128)throw Error('MIDI: невалидные данные события');if(ch===9)continue;const key=ch*128+x;
   if(kind===0x90&&y){if(!on.has(key))on.set(key,[]);on.get(key).push(tick)}else if(kind===0x80||kind===0x90&&!y){const q=on.get(key),start=q?.shift();if(start!==undefined&&tick>start){notes.push({ch,position:start,duration:tick-start,tone:x});if(++totalNotes>20000)throw Error('MIDI: слишком много нот')}}
  }p=end;
  for(const ch of new Set(notes.map(n=>n.ch))){const nn=notes.filter(n=>n.ch===ch).sort((a,b)=>a.position-b.position).map(n=>({...n,lyric:lyrics.get(n.position)||'а',...(!lyrics.has(n.position)?{phonetic_hint:'ru/a'}:{})}));if(!nn.length)continue;const i=tracks.length;tracks.push({track_name:name+' · '+(ch+1)});voice_parts.push({track_no:i,position:0,duration:Math.max(...nn.map(n=>n.position+n.duration)),notes:nn})}
 }
 const tm=new Map();for(const t of tempos)tm.set(t.position,t);return {name:'MIDI import',resolution:ppq,tracks,voice_parts,tempos:[...tm.values()].sort((a,b)=>a.position-b.position)}
}
