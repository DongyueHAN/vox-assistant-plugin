// Separate view, never a second agent or an audio-device owner.
// A local named pipe carries snapshots after a launch-only two-way proof; no TCP port or DSH ticket.
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,realpath,mkdtemp,rm} from 'node:fs/promises';
import {join,basename,dirname,resolve,win32} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import protocol from './protocol.cjs';
import link from './private-link.cjs';
import {readOriginalPortrait} from '../src/local-startup.js';
import fishAssets from './fish-assets.cjs';

const appFile=fileURLToPath(new URL('./main.cjs',import.meta.url));
const exePath=p=>typeof p==='string'&&/^[a-z]:[\\/]/iu.test(p)&&!/[<>:"|?*\x00-\x1f]/u.test(p.slice(2))&&
  !p.slice(3).split(/[\\/]/u).some(n=>!n||n==='.'||n==='..'||/[. ]$/u.test(n))&&win32.basename(p).toLowerCase()==='electron.exe';
export const validPetConfig=c=>!!(c&&typeof c==='object'&&c.enabled===true&&exePath(c.executable)&&/^[\da-f]{64}$/iu.test(c.sha256));
async function verify(c){
  if(process.platform!=='win32'||!validPetConfig(c))throw Error('pet-unconfigured');
  const p=resolve(c.executable),st=await lstat(p);
  if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>768*1024*1024||
     (await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('pet-runtime');
  const hash=createHash('sha256');for await(const part of createReadStream(p))hash.update(part);
  if(hash.digest('hex')!==c.sha256.toLowerCase())throw Error('pet-runtime-pin');
  return p;
}
async function allocateProfile(){return mkdtemp(join(await realpath(tmpdir()),'vox-xiaozi-pet-'))}
async function forgetProfile(path){
  if(!path)return;
  const base=await realpath(tmpdir());
  if(dirname(path)!==base||!/^vox-xiaozi-pet-[a-z0-9]{6}$/iu.test(basename(path))||await realpath(path)!==path)return;
  await rm(path,{recursive:true,force:false,maxRetries:3,retryDelay:75});
}
function launch(exe,profile,key){
  const env={APPDATA:profile,LOCALAPPDATA:profile,TEMP:profile,TMP:profile,VOX_PET_LAUNCH_NONCE:key};
  for(const name of ['SystemRoot','WINDIR','SystemDrive'])if(process.env[name])env[name]=process.env[name];
  return spawn(exe,[appFile,'--user-data-dir='+profile],{cwd:dirname(appFile),env,stdio:['ignore','pipe','ignore'],windowsHide:true,shell:false});
}
export function createDesktopPet({startup={},getSnapshot=()=>null,subscribeSnapshot=()=>()=>{},
  invoke=()=>{},onVisibility=()=>{},onArt=()=>{},onFishArt=()=>{}},deps={}){
  // Overrides for isolated tests are passed as JS functions by the host only,
  // never deserialized from settings, the network, or a renderer.
  const validate=deps.verify??verify,launchChild=deps.launch??launch,allocate=deps.allocate??allocateProfile,
    forget=deps.forget??forgetProfile,now=deps.now??Date.now,platform=deps.platform??process.platform;
  const needsLink=!deps.launch||deps.privateLink===true;
  let group=null,retiring=null,disposed=false;
  function notify(b){try{onVisibility(b)}catch{}}
  const isSupported=()=>platform==='win32'&&validPetConfig(startup.desktopPet);
  function send(g,msg){
    if(!g.input?.writable||g.input.destroyed||g.input.writableLength>128*1024)return close(g,'pet-connection');
    try{g.input.write(JSON.stringify(msg)+'\n')}catch{close(g,'pet-connection')}
  }
  function close(g,why){
    if(g.ending)return;g.ending=true;if(group===g)group=null;
    clearTimeout(g.boot);clearInterval(g.beat);
    try{g.unsub?.()}catch{}g.unsub=null;
    try{g.detach?.()}catch{}
    g.visible=false;notify(false);
    if(!g.settled){g.settled=true;g.done({ok:false,reason:why});}
    if(g.child&&!g.exited){retiring=g;try{g.input?.end()}catch{}
      // A graceful EOF lets Electron close its profile; only our own child is
      // force-stopped if it does not exit. Never enumerate or kill other apps.
      const p=g.child;g.kill=setTimeout(()=>{if(!g.exited){try{p.kill()}catch{}}},900);g.kill.unref?.();}
  }
  function publish(g,s){
    if(!g.visible||g.ending)return;
    const v=protocol.snapshot(s),text=v.caption??'';
    // The binding comparison is local: no session/turn/epoch is sent to the child.
    const binding=JSON.stringify([s?.sessionId??null,s?.epoch??null,s?.turn??s?.turnId??null]);
    if(g.binding!==undefined&&g.binding!==binding){g.caption=text;g.until=0}
    g.binding=binding;
    if(!text){g.caption='';g.until=0}
    else if(text!==g.caption){g.caption=text;g.until=now()+6000}
    if(!(g.until>now()))delete v.caption;
    send(g,{t:'view',v});
  }
  function receive(g,msg){
    if(group!==g||g.ending)return;
    if(!msg||typeof msg!=='object'||Array.isArray(msg)||Object.keys(msg).some(k=>!['t','a'].includes(k)))return close(g,'pet-protocol');
    if(needsLink&&msg.t==='pipe'){
      if(g.input||g.proved||!link.nameOK(msg.a))return close(g,'pet-protocol');
      try{g.input=link.connectParent(msg.a,g.key,g.challenge,()=>close(g,'pet-connection'))}catch{return close(g,'pet-connection')}
      return;
    }
    if(needsLink&&msg.t==='proved'){
      if(g.proved||!g.input||!link.eq(msg.a,g.challenge))return close(g,'pet-protocol');
      g.proved=true;g.key=g.challenge=null;return;
    }
    if(needsLink&&!g.proved)return close(g,'pet-protocol');
    if(msg.t==='hidden')return close(g,'pet-hidden');
    if(msg.t==='ready'){
      if(g.visible)return close(g,'pet-protocol');
      g.seen=now();g.visible=true;clearTimeout(g.boot);
      try{
        g.unsub=subscribeSnapshot(s=>publish(g,s));
        if(typeof g.unsub!=='function')throw Error('subscription');
      }catch{return close(g,'pet-source')}
      notify(true);
      try{publish(g,getSnapshot())}catch{close(g,'pet-source')}
      if(!g.ending){
        send(g,{t:'fish-local',status:g.fishState??'unavailable'});
        let portrait=null;
        try{portrait=deps.media?deps.media()?.portrait:readOriginalPortrait(startup.renderAssets)}catch{}
        g.artSent=typeof portrait==='string';
        send(g,g.artSent?{t:'art',portrait}:{t:'art-none'});
      }
      if(!g.ending&&!g.settled){g.settled=true;g.done({ok:true})}
      return;
    }
    if(!g.visible)return close(g,'pet-protocol');
    if(msg.t==='pulse'){g.seen=now();return}
    if(msg.t==='art-status'&&['ready','unavailable','decode-error'].includes(msg.a)){
      if(g.artReported)return;g.artReported=true;
      try{onArt(g.artSent===true?msg.a:'unavailable')}catch{}return
    }
    if(msg.t==='fish-status'&&['ready','unavailable','invalid','decode-error'].includes(msg.a)){
      if(g.fishReported)return;g.fishReported=true;
      try{onFishArt(g.fishState==='ready'?msg.a:g.fishState??'unavailable')}catch{}return
    }
    const action=msg.t==='action'&&protocol.parseAction(msg.a);
    if(!action)return close(g,'pet-protocol');
    // Emergency stop is never rate-limited by an earlier non-stop action.
    if(action!=='stop-voice'&&now()-g.lastAction<150)return;
    if(action!=='stop-voice')g.lastAction=now();
    // Callback only: parent owns trusted owner/session/mic admission.
    try{Promise.resolve(invoke(action)).catch(()=>{})}catch{}
  }
  async function start(){
    if(disposed||!isSupported())return {ok:false,reason:disposed?'pet-disposed':'pet-unconfigured'};
    if(retiring&&!retiring.exited)return {ok:false,reason:'pet-stopping'};
    if(group)return group.pending;
    const g={visible:false,seen:0,lastAction:-Infinity,ending:false,exited:false};group=g;
    g.pending=new Promise(done=>{g.done=done});
    (async()=>{
      try{
        const exe=await validate(startup.desktopPet);if(g.ending)return;
        const profile=await allocate();g.profile=profile;
        if(g.ending){await forget(profile).catch(()=>{});return;}
        g.fishState=startup.fishAssetsInvalid?'invalid':fishAssets.stageFishAssets(profile,startup.fishAssets);
        if(needsLink){g.key=randomBytes(24).toString('hex');g.challenge=randomBytes(24).toString('hex')}
        const p=g.child=launchChild(exe,profile,g.key);
        if(!needsLink)g.input=p.stdin;
        p.once('error',()=>close(g,'pet-launch'));
        p.once('close',()=>{g.exited=true;if(retiring===g)retiring=null;clearTimeout(g.kill);close(g,'pet-exit');void forget(profile).catch(()=>{})});
        p.stdin?.on('error',()=>close(g,'pet-connection'));
        p.stdout.on('error',()=>close(g,'pet-connection'));
        p.stdout.on('end',()=>close(g,'pet-connection'));
        g.detach=protocol.readLines(p.stdout,512,msg=>receive(g,msg),()=>close(g,'pet-protocol'));
        g.boot=setTimeout(()=>close(g,'pet-timeout'),deps.bootMs??12000);g.boot.unref?.();
        g.beat=setInterval(()=>{if(g.visible){
          if(now()-g.seen>(deps.staleMs??4500))return close(g,'pet-disconnected');
          send(g,{t:'ping'});
        }},deps.pulseMs??900);g.beat.unref?.();
      }catch(e){if(!g.child&&g.profile)await forget(g.profile).catch(()=>{});close(g,['pet-runtime','pet-runtime-pin','pet-unconfigured'].includes(e?.message)?e.message:'pet-launch');}
    })();
    return g.pending;
  }
  return {start,stop(){if(group)close(group,'pet-stopped')},
    dispose(){disposed=true;if(group)close(group,'pet-disposed')},
    isVisible:()=>!!group?.visible,isSupported};
}
