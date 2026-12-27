// Package-local adaptations of the shared legacy renderer. Source fragments
// remain reusable by the standalone clients. Fail the build if anchors drift.
function once(text,before,after){
  if(text.split(before).length!==2)throw Error('completion adapter anchor changed: '+before.slice(0,80));
  return text.replace(before,()=>after);
}
export function adaptCompletionSummary(text){
  return once(once(text,'&& prev.blank === row.blank && prev.completionId === row.completionId',
    '&& prev.blank === row.blank && prev.completionId === row.completionId && prev.turnCursor===row.turnCursor'),
    'blank:!!row.blank,completionId:', 'blank:!!row.blank,turnCursor:values.voxCompanionTurnCompletion,completionId:');
}

// For one renderer generation: first value (including after access or
// connection loss) is only a baseline. Missing is distinct from "no success".
export function createCompletionEdges(){
  let previous=new Map();
  return (sessions,trusted)=>{
    const next=new Map(),arrivals=[];
    if(trusted)for(const row of sessions){
      const id=row?.id,k=row?.turnCursor;
      if(typeof id!=='string'||!id||!Number.isSafeInteger(k)||k < -1 || next.has(id))continue;
      const was=previous.get(id);
      next.set(id,was===undefined ? k : Math.max(was,k));
      if(was!==undefined&&k>was)arrivals.push({key:JSON.stringify([id,'turn-end',k]),kind:'complete',native:true,
        sessionId:id,title:String(row.title||'未命名会话').slice(0,120)});
    }
    previous=next;return arrivals;
  };
}

// Renderer-local resources only; readStartup and local-media pin the optional
// PCM. No subprocess, TTS, URL, generation or model round trip.
export function playPinnedCompletion(audio,clips,index,finished){
  if(!Number.isInteger(index)||index<0||index>=3||!clips[index])return false;
  const pcm=atob(clips[index]);
  if(pcm.length<10000||pcm.length>106000||pcm.length%2)return false;
  const buffer=audio.createBuffer(1,pcm.length/2,24000),view=buffer.getChannelData(0);
  for(let i=0;i<view.length;i++){
    const v=pcm.charCodeAt(i*2)|(pcm.charCodeAt(i*2+1)<<8);
    view[i]=(v>=32768?v-65536:v)/32768;
  }
  const source=audio.createBufferSource();
  source.buffer=buffer;source.connect(audio.destination);
  source.onended=()=>{source.disconnect();finished()};
  source.start();return true;
}
// DSH may have two views of the same owner profile. Arbitrate just the
// short audible dispatch among same-origin renderers. No titles, text, raw
// session IDs or audio assets are written to storage.
export async function ringCompletionOnce(key, play, env=globalThis){
  if(!env.navigator?.locks?.request||!env.crypto?.subtle)return play();
  let digest;
  try{
    const bytes=await env.crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  }catch{return play()}
  return env.navigator.locks.request('vox-companion/completion-sound',async()=>{
    const slot='voxPurple.bellReceipts.v1',now=Date.now();
    let receipts=[];
    try{
      const parsed=JSON.parse(env.localStorage.getItem(slot)||'[]');
      if(Array.isArray(parsed))receipts=parsed.filter(r=>Array.isArray(r)&&typeof r[0]==='string'&&
        Number.isFinite(r[1])&&r[1]>now-30000&&r[1]<=now).slice(-63);
    }catch{}
    if(receipts.some(r=>r[0]===digest))return false;
    if(!await play())return false;
    try{env.localStorage.setItem(slot,JSON.stringify([...receipts,[digest,Date.now()]]))}catch{}
    return true;
  });
}

export function adaptCompletionInbox(text){
  const r=(a,b)=>{text=once(text,a,b)};
  r("const kinds = new Set(['approval', 'choice', 'manual']);",createCompletionEdges.toString()+"\n  const kinds = new Set(['approval', 'choice', 'manual']);");
  r('const notified=new Map(), completions=new Map();','const notified=new Map(), completions=new Map(), edges=createCompletionEdges();');
  r('return completions.get(completion.sessionId)===completion.key&&visible.has(completion.sessionId)',
    'return (completion.native || completions.get(completion.sessionId)===completion.key)&&visible.has(completion.sessionId)');
  r('const timestamp=now(),announce=',"const fresh=edges(snapshot.sessions,trustworthy);\n      const timestamp=now(),announce=");
  r('function display(sound=false){', 'function display(sound=false,turnChimes=[]){');
  r(':null,sound});', ':null,sound,turnChimes});');
  r('display(sound);\n    }', 'display(sound,turnChimes);\n    }');
  r('let sound=false;\n      for(const item of arrival){',
    "for(const item of fresh)enqueue(item);\n      const turnChimes=[];let sound=false;\n      for(const item of arrival){");
  r("if(item.kind==='complete'){alerts.push({completion:item});continue}",
    "if(item.kind==='complete'){alerts.push({completion:item});if(item.native){sound='turn';turnChimes.push(item.key);}continue}");
  r('alerts.push(bundle);sound=true;', "alerts.push(bundle);sound=sound||true;");
  r('function ping() {\n      if(!soundEnabled||!foreground())return;',
    ringCompletionOnce.toString()+'\n    '+playPinnedCompletion.toString()+"\n    async function ping(native=false,deadline=Date.now()+1500) {\n      if(!soundEnabled || !shell.isConnected || Date.now()>deadline || (!native&&!foreground()) || (native&&(shell.dataset.phase==='speaking'||shell.classList.contains('vp-voice-active'))))return;");
  r("opened.resume().then(()=>{if(audio===opened&&opened.state==='running'&&foreground())ping()}).catch(()=>{});\n          return;",
    "let timer;try{await Promise.race([opened.resume(),new Promise(resolve=>{timer=setTimeout(resolve,Math.max(0,deadline-Date.now()))})]);}finally{clearTimeout(timer)}\n          return audio===opened&&opened.state==='running'?ping(native,deadline):false;");
  r('osc.start(t); osc.stop(t+.32);', 'osc.start(t); osc.stop(t+.32);return true;');
  r("suspendLater();\n        const osc=audio.createOscillator()",
    "if(native&&completionClipIndex>=0){clearTimeout(idleTimer);if(playPinnedCompletion(audio,bundledWakeClips,completionClipIndex,suspendLater))return true;}\n        suspendLater();\n        const osc=audio.createOscillator()");
  r("sound:chime, phase='loading'","sound:chime, turnChimes=[], phase='loading'");
  r("if (sig === previous) return;\n      previous=sig;\n      if (chime) ping();",
    "if(chime==='turn'){const deadline=Date.now()+1500;for(const key of turnChimes)void ringCompletionOnce(key,()=>ping(true,deadline)).catch(()=>{});}else if(chime)void ping();\n      if (sig === previous) return;\n      previous=sig;");
  // A changed mute setting takes effect in already-open windows, not just after refresh.
  r('sound.onclick=toggleSound;', "const syncBell=e=>{if(e.key!=='voxPurple.chime')return;soundEnabled=e.newValue!=='off';soundState()};\n    g.addEventListener('storage',syncBell);sound.onclick=toggleSound;");
  r("document.removeEventListener('pointerdown',unlock,true);", "g.removeEventListener('storage',syncBell);\n      document.removeEventListener('pointerdown',unlock,true);");
  return text;
}
