
import {randomUUID} from 'node:crypto';
import {WebSocketServer,WebSocket} from '../vendor/ws/wrapper.mjs';
import {localOwner,localOrigin} from '../voice/service.mjs';
import {createDesktopPet} from '../desktop-pet/host.mjs';
import {readStartup} from './local-startup.js';

const route='/dsh-purple-live/v1/pet-control';
const states=new Set(['idle','off','starting','warming','mic','standby','rearming','listening','capture','thinking','speaking','paused','ducking','recovering','awoken','modelWait','cue','modelReady','error','review']);
const bools=['active','micActive','userSpeaking','assistantSpeaking','thinking','paused','wakeEnabled'];
const actions=new Set(['open-settings','open-session','start-voice','stop-voice','interrupt']);
function snapshotFrom(v) {
 if(!v||typeof v!=='object'||Array.isArray(v)||!states.has(v.state))return null;
 if(bools.some(k=>typeof v[k]!=='boolean')||['inputLevel','outputLevel'].some(k=>!Number.isFinite(v[k])||v[k]<0||v[k]>1))return null;
 const state={state:v.state};for(const k of bools)state[k]=v[k];
 state.inputLevel=v.micActive?v.inputLevel:0;
 state.outputLevel=v.assistantSpeaking?v.outputLevel:0;
 state.error=v.error==='voice-error'?'voice-error':null;
 if(['classic','blob','fish'].includes(v.petSkin))state.petSkin=v.petSkin;
 // Metadata stays in this parent process to invalidate captions across turns; protocol.cjs never exposes it to the child.
 state.sessionId=typeof v.sessionId==='string'&&/^[A-Za-z0-9_-]{1,160}$/u.test(v.sessionId)?v.sessionId:null;
 state.turnId=Number.isSafeInteger(v.turnId)&&v.turnId>=0?v.turnId:null;
 // Owner identity, transcripts and any extra properties
 // never reach the pet protocol. Session and turn stay in the parent only.
 if(v.petCaptionEnabled===true&&v.assistantSpeaking&&typeof v.caption==='string'){
   const line=Array.from(v.caption.replace(/[\u0000-\u001f\u007f]/gu,' ').trim()).slice(0,60).join('');
   if(line){state.petCaptionEnabled=true;state.caption=line;}
 }
 return Object.freeze(state);
}
export {snapshotFrom as desktopSnapshot};
export function installDesktopPetControl(ctx,{startup,makePet=createDesktopPet,voiceActive=()=>false,detachVoice=()=>{}}={}) {
 if(process.platform!=='win32'||typeof ctx.webServer?.registerUpgrade!=='function')return {dispose(){}};
 try{startup??=readStartup()}catch{startup={}}
 const wss=new WebSocketServer({noServer:true,maxPayload:4096,perMessageDeflate:false});
 let owner=null,disposed=false,snapshot=null,heartbeat=null,seenAt=0,lease=null;
 function revokeLease(){const old=lease;lease=null;if(old)try{detachVoice(old)}catch{}}
 const listeners=new Set(),publish=(v)=>{snapshot=v;for(const fn of listeners)try{fn(v)}catch{}};
 const send=(v)=>{if(owner?.readyState===WebSocket.OPEN&&owner.bufferedAmount<32768)try{owner.send(JSON.stringify(v))}catch{}};
 const pet=makePet({startup,getSnapshot:()=>snapshot,subscribeSnapshot(fn){listeners.add(fn);fn(snapshot);return()=>listeners.delete(fn)},
  invoke(action){if(actions.has(action))send({t:'action',action})},
  onArt(status){if(['ready','unavailable','decode-error'].includes(status))send({t:'pet-art',status})},
  onFishArt(status){if(['ready','unavailable','invalid','decode-error'].includes(status))send({t:'pet-fish-art',status})},
  onVisibility(visible){if(!visible)revokeLease();send({t:'pet-status',healthy:true,visible:visible===true,...(visible&&lease?{viewLease:lease}:{})})}});
 function finish(ws) {
   if(owner!==ws)return;
   revokeLease();owner=null;clearInterval(heartbeat);heartbeat=null;seenAt=0;
   pet.stop();publish(null);
 }
 const unreg=ctx.webServer.registerUpgrade({path:route,auth:'required',handler(req,socket,head,peer){
   const refuse=(code)=>socket.end('HTTP/1.1 '+code+' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
   if(!localOwner(req,peer)||!localOrigin(req))return refuse(403);
   if(disposed||owner)return refuse(409);
   wss.handleUpgrade(req,socket,head,ws=>{
     owner=ws;seenAt=Date.now();let starting=false,started=false,windowAt=Date.now(),count=0,alive=true;
     ws.on('pong',()=>{alive=true;seenAt=Date.now()});
     heartbeat=setInterval(()=>{
       if(!alive||Date.now()-seenAt>15000){ws.terminate();return}
       alive=false;try{ws.ping()}catch{ws.terminate()}
     },5000);heartbeat.unref?.();
     ws.on('error',()=>finish(ws));ws.on('close',()=>finish(ws));
     ws.on('message',async(bytes,binary)=>{
       if(owner!==ws||binary)return;
       const now=Date.now();if(now-windowAt>=1000){count=0;windowAt=now}if(++count>40){ws.close(1008);return}
       let m;try{m=JSON.parse(bytes.toString())}catch{return}
       if(m?.t==='start-pet'&&!starting&&!started){
         if(voiceActive()){send({t:'pet-status',healthy:false,visible:false,reason:'voice-active'});return}
         lease=randomUUID();starting=true;let result;
         try{result=await pet.start()}catch{result={ok:false,reason:'pet-start'}}
         starting=false;if(owner!==ws){pet.stop();return}
         started=result?.ok===true&&!!lease&&pet.isVisible()===true;if(!started){revokeLease();pet.stop()}
         send({t:'pet-status',healthy:started,visible:started&&pet.isVisible(),reason:started?null:result?.reason??'pet-start',...(started&&lease?{viewLease:lease}:{})});
       }else if(m?.t==='state'){
         const s=snapshotFrom(m.snapshot);if(s)publish(s);
       }
     });
   });
 }});
 return {admitVoice(message){if(!lease)return message?.viewLease===undefined;return message?.mode==='native'&&message.viewLease===lease&&pet.isVisible()===true},dispose(){if(disposed)return;disposed=true;unreg?.();const old=owner;if(old){finish(old);old.terminate()}pet.dispose();listeners.clear();wss.close()}};
}
