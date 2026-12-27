'use strict';
// Adapted from VoxDesk Beta1's fish presentation protocol. Do NOT forward the
// whole shared snapshot: it belongs to the host and can gain fields later.
const actions=Object.freeze(['open-settings','open-session','start-voice','stop-voice','interrupt']);
const states=new Set(['offline','idle','starting','standby','rearming','listening','thinking',
  'speaking','recovering','ducking','interrupted','paused','error','review','stopping','sleep',
  'modelWait','modelReady','processing','wake','ready','stopped','warming','mic','capture','awoken','cue','off']);
const level=n=>typeof n==='number'&&Number.isFinite(n)?Math.min(1,Math.max(0,n)):0;
function snapshot(obj={}) {
  const v=obj&&typeof obj==='object'?obj:{};
  if(v.connected===false)return snapshot({state:'offline'});
  const active=v.active===true||(v.connected===true&&(v.mode==='manual'||v.mode==='wake'));
  const out={state:v.error==='voice-error'&&!active?'error':states.has(v.state)?v.state:states.has(v.phase)?v.phase:v.phase==='off'?'idle':'offline',active,
    micActive:v.micActive===true,inputLevel:level(v.inputLevel??v.inputVolume),outputLevel:level(v.outputLevel??v.outputVolume),
    userSpeaking:v.userSpeaking===true,assistantSpeaking:v.assistantSpeaking===true,
    paused:v.paused===true,thinking:v.thinking===true,wakeEnabled:v.wakeEnabled===true||(v.connected===true&&v.mode==='wake'),
    };
  if(['classic','blob','fish'].includes(v.petSkin))out.petSkin=v.petSkin;
  if(v.petCaptionEnabled===true&&active&&typeof v.caption==='string'){
    const caption=Array.from(v.caption.slice(0,384).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu,' ').replace(/\s+/gu,' ').trim()).slice(0,60).join('');
    if(caption)out.caption=caption;
  }
  return out;
}
function parseAction(value){return typeof value==='string'&&actions.includes(value)?value:null;}
function readLines(stream,max,receive,bad) {
  let parts=[],len=0,failed=false;
  function fail(){if(!failed){failed=true;parts=[];bad();}}
  function data(chunk){
    if(failed)return;
    const b=Buffer.from(chunk);let i=0;
    while(i<b.length&&!failed){
      let j=b.indexOf(10,i);const final=j!==-1;if(!final)j=b.length;
      const part=b.subarray(i,j);len+=part.length;if(len>max)return fail();if(part.length)parts.push(part);
      if(final){
        const line=Buffer.concat(parts,len).toString('utf8');parts=[];len=0;
        // Windows Electron may prefix stdout with one CRLF. Blank frames are not heartbeats.
        if(line!==''&&line!=='\r'){try{receive(JSON.parse(line))}catch{return fail()}}
      }
      i=j+1;
    }
  }
  stream.on('data',data);
  return ()=>{failed=true;parts=[];stream.off('data',data)};
}
function placement(work, anchor, scale){
  scale=Math.min(1.6,Math.max(.7,Number.isFinite(scale)?scale:1));
  const width=Math.min(work.width,Math.round(238*scale));
  const height=Math.min(work.height,Math.round(192*scale));
  return {x:Math.round(Math.max(work.x,Math.min(work.x+work.width-width,(anchor?.x??(work.x+work.width-width/2-20))-width/2))),
    y:Math.round(Math.max(work.y,Math.min(work.y+work.height-height,(anchor?.y??(work.y+work.height-16))-height))),width,height};
}
module.exports={actions,parseAction,snapshot,readLines,placement};
