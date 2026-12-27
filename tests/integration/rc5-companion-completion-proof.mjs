import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync,realpathSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';

if(process.platform!=='win32'||!process.argv[2]){console.log('SKIP: pass installed Windows RC.5 path');process.exit(0)}
const install=resolve(process.argv[2]),exe=join(install,'DeepSeek Harness.exe'),root=fileURLToPath(new URL('../../',import.meta.url)),cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const holdMs=Number(process.env.VOX_COMPLETION_HOLD_MS??3000);assert.ok(Number.isInteger(holdMs)&&holdMs>=3000&&holdMs<=110000);
const browser=process.argv[3]??join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
assert.ok(existsSync(exe)&&existsSync(browser));
const tempParent=realpathSync(tmpdir()),home=mkdtempSync(join(tempParent,'vox-rc5-completion-')),edgeHome=join(home,'edge');
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_COMPLETION_PROOF:'1',npm_config_offline:'true',npm_config_ignore_scripts:'true'};
for(const k of Object.keys(env))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_(?:STARTUP_CONFIG|ENGINE_ROOT|RENDER_ASSETS|DUPLEX_HOME|SPEECH_STREAM)$/i.test(k))delete env[k];
env.VOX_STARTUP_CONFIG=join(home,'voice.json');writeFileSync(env.VOX_STARTUP_CONFIG,'{}');
let host,edge,hostLogs='',entry,primaryFailure;const sockets=[];
const scrub=s=>String(s).replace(/[?&]token=[^\s&"']+/giu,'[redacted]').slice(-1700);
function sync(args){const r=spawnSync(exe,['--expose-internals',cli,...args],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});if(r.status!==0)throw Error(scrub(r.stderr??r.error))}
const flag=k=>join(home,k),touch=k=>writeFileSync(flag(k),'1');
async function until(fn,label,ms=25000){const end=Date.now()+ms;while(Date.now()<end){if(existsSync(flag('error')))throw Error(readFileSync(flag('error'),'utf8'));const v=await fn();if(v)return v;await sleep(60)}throw Error('Timed out: '+label+' '+scrub(hostLogs))}
function stop(p){if(!p||p.exitCode!==null||p.signalCode!==null)return Promise.resolve();const end=new Promise(ok=>p.once('close',ok));p.kill();return end}
try{
 sync(['--profile','voxproof','--from-default-profile','web','--dump-config']);
 sync(['plugin','--profile','voxproof','add','link:'+join(root,'packages','dsh-companion'),'--offline']);
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 const patch=flag('fixture.patch.yml');writeFileSync(patch,[
  '- insert:','    - id: vox-completion-proof','      name: '+JSON.stringify(new URL('./rc5-companion-completion-fixture.mjs',import.meta.url).href),
  '- id: agent-default-model','  config:','    provider: vox-completion-proof','    model: mock',''
 ].join('\n'));
 host=spawn(exe,['--expose-internals',cli,'--profile','voxproof','--patch',patch,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 for(const io of [host.stdout,host.stderr])io.on('data',b=>{hostLogs=(hostLogs+b.toString()).slice(-16000);const m=hostLogs.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u);if(m)entry=m[1]});
 await until(()=>existsSync(flag('ready'))&&entry,'host and synthetic sessions',60000);
 const {a,b,initial}=JSON.parse(readFileSync(flag('ready'),'utf8'));const url=new URL(entry);assert.equal(url.origin,'http://127.0.0.1:'+port);
 edge=spawn(browser,['--headless=new','--mute-audio','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
  '--user-data-dir='+edgeHome,'--window-size=1180,900','about:blank'],{cwd:home,env,windowsHide:true,stdio:['ignore','ignore','ignore']});
 const devFile=join(edgeHome,'DevToolsActivePort');await until(()=>existsSync(devFile),'isolated browser debug port');
 const debugPort=Number(readFileSync(devFile,'utf8').split(/\r?\n/u)[0]);assert.ok(Number.isSafeInteger(debugPort)&&debugPort>0);
 const targets=await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();
 const target=targets.find(t=>t.type==='page'&&t.url==='about:blank');assert.ok(target);
 // Both tabs belong to the same disposable BrowserContext, owner origin and
 // application instance. Instrument real audio start/resume, never replace
 // its implementation or force autoplay. This browser's physical output is muted.
 async function connect(target){
  const endpoint=new URL(target.webSocketDebuggerUrl);assert.equal(endpoint.hostname,'127.0.0.1');
  const peer=new WebSocket(endpoint.href);sockets.push(peer);
  await new Promise((ok,fail)=>{peer.addEventListener('open',ok,{once:true});peer.addEventListener('error',fail,{once:true})});
  let nextId=0;const pending=new Map();
  function cdp(method,params={}){
   const id=++nextId;return new Promise((ok,fail)=>{pending.set(id,{ok,fail});peer.send(JSON.stringify({id,method,params}))});
  }
  peer.addEventListener('message',event=>{
   const m=JSON.parse(event.data);
   if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.fail(Error(m.error.message)):p.ok(m.result)}
   if(m.method==='Fetch.requestPaused'){
    const request=m.params,allowed=request.request.url.startsWith('http://127.0.0.1:'+port+'/');
    void cdp(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:request.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(()=>{});
   }
  });
  async function evaluate(expression){
   const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
   if(r.exceptionDetails)throw Error('DOM evaluation failed: '+(r.exceptionDetails.text??'unknown'));return r.result.value;
  }
  await cdp('Page.enable');await cdp('Runtime.enable');
  await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`window.__cueStarts=0;window.__audioUnlocked=false;window.__claimAttempts=0;const start=OscillatorNode.prototype.start;OscillatorNode.prototype.start=function(...args){if(this.frequency.value===784)window.__cueStarts++;return start.apply(this,args)};const originalAudio=globalThis.AudioContext;window.AudioContext=new Proxy(originalAudio,{construct(target,args,newTarget){const ctx=Reflect.construct(target,args,newTarget);if(ctx.state==='running')window.__audioUnlocked=true;else ctx.addEventListener('statechange',()=>{if(ctx.state==='running')window.__audioUnlocked=true});return ctx}});const resume=AudioContext.prototype.resume;AudioContext.prototype.resume=function(...args){return resume.apply(this,args).then(result=>{if(this.state==='running')window.__audioUnlocked=true;return result})};const LK=globalThis.LockManager;if(LK){const request=LK.prototype.request;LK.prototype.request=function(...args){if(args[0]==='vox-companion/completion-sound')window.__claimAttempts++;return request.apply(this,args)}}`});
  await cdp('Page.navigate',{url:entry});
  const cursors=()=>evaluate(`(()=>{let snap;const off=window.__voxPurpleBridge?.subscribe(x=>snap=x);off?.();return snap?{rows:snap.sessions.map(r=>({id:r.id,c:r.turnCursor})),active:snap.activeId,phase:snap.phase}:null})()`);
  await until(async()=>{const v=await cursors();return v?.rows.some(r=>r.id===a&&r.c===initial)},'renderer received authorized completion baseline');
  const view=()=>evaluate(`(()=>{const v=document.querySelector('.vox-purple .vp-bubble');return {sound:window.__cueStarts,unlocked:window.__audioUnlocked,claims:window.__claimAttempts,text:v&&!v.hidden?v.textContent:'',phase:v?.dataset.kind}})()`);
  assert.equal((await view()).sound,0);
  return {cdp,evaluate,cursors,view,target};
 }
 const first=await connect(target),{cdp,evaluate,cursors,view}=first;
 const created=await cdp('Target.createTarget',{url:'about:blank'});
 const secondTarget=await until(async()=>{const tabs=await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();return tabs.find(t=>t.id===created.targetId&&t.url==='about:blank')},'second test tab');
 const second=await connect(secondTarget);
 assert.equal(await evaluate('location.origin'),await second.evaluate('location.origin'));
 assert.equal(await second.evaluate('Boolean(navigator.locks && crypto.subtle)'),true);
 // Use a real host user gesture to unlock autoplay; leave a DIFFERENT
 // session selected while the synthetic long turn proceeds.
 for(const tab of [first,second]){
  await tab.cdp('Target.activateTarget',{targetId:tab.target.id});
  await tab.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:12,y:12,button:'left',clickCount:1});
  await tab.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:12,y:12,button:'left',clickCount:1});
  assert.equal(await tab.evaluate('window.__voxPurpleBridge.navigate('+JSON.stringify(b)+')'),true);
  await until(async()=>(await tab.cursors())?.active===b,'different foreground session');
  await until(()=>tab.evaluate('window.__audioUnlocked===true && navigator.userActivation.hasBeenActive'),'native audio gesture unlocked');
 }

 const away=await cdp('Target.createTarget',{url:'about:blank'});await cdp('Target.activateTarget',{targetId:away.targetId});
 await until(()=>evaluate("document.visibilityState==='hidden' || !document.hasFocus()"),'headless app is in background');
 touch('start');await until(()=>existsSync(flag('streaming')),'partial model output');
 await sleep(holdMs);
 for(const tab of [first,second]){const v=await tab.view();assert.equal(v.sound,0);assert.equal(v.claims,0);assert.doesNotMatch(v.text,/任务已完成/)}
 touch('release');await until(()=>existsSync(flag('success')),'native success');
 const {end:expected}=JSON.parse(readFileSync(flag('success'),'utf8'));
 await until(async()=>{
  const both=await Promise.all([first.cursors(),second.cursors()]);
  return both.every(v=>v?.rows.some(r=>r.id===a&&r.c===expected));
 },'both owner Web views received the same authoritative success cursor');
 await until(async()=>{const r=await Promise.all([first.view(),second.view()]);return r.every(v=>v.claims===1&&v.text.includes('合成后台提醒甲')&&v.text.includes('任务已完成')) && r.reduce((n,v)=>n+v.sound,0)===1},'both visual/claim paths, exactly one physical-audio dispatch scheduled');
 // Wait beyond the claim playback deadline to detect a late second dispatch
 // from the hidden view. Neither renderer may have skipped the claim path.
 await sleep(1750);
 const finalViews=await Promise.all([first.view(),second.view()]);
 assert.equal(finalViews.reduce((n,v)=>n+v.sound,0),1);assert.deepEqual(finalViews.map(v=>v.claims),[1,1]);
 await cdp('Target.activateTarget',{targetId:target.id});await cdp('Target.closeTarget',{targetId:away.targetId});
 touch('negative');await until(()=>existsSync(flag('finished')),'cancellation and voice suppression');
 const afterNegative=await Promise.all([first.view(),second.view()]);
 assert.equal(afterNegative.reduce((n,v)=>n+v.sound,0),1);assert.deepEqual(afterNegative.map(v=>v.claims),[1,1]);
 for(const tab of [first,second]){
  await tab.cdp('Page.reload',{ignoreCache:true});
  await until(async()=>{const v=await tab.cursors();return v?.rows.some(r=>r.id===a&&r.c===expected)},'reloaded baseline ready');
  const v=await tab.view();assert.equal(v.sound,0);assert.equal(v.claims,0);assert.doesNotMatch(v.text,/任务已完成/);
 }
 console.log(JSON.stringify({...JSON.parse(readFileSync(flag('finished'),'utf8')),nativeHost:'RC.5',provider:'local deterministic mock',renderer:'official link / isolated headless Edge',foregroundDifferent:true,wholeAppBackground:true,heldAfterFirstChunkMs:holdMs,ownerViews:2,identicalCompletionCursor:true,unlockedViews:2,successBubbles:2,claimAttempts:finalViews.map(v=>v.claims),bellsByView:finalViews.map(v=>v.sound),scheduledCompletionBells:1,afterReload:0,physicalSpeakerVerified:false}));
}catch(e){primaryFailure=e}
finally{
 // Edge's launcher can exit while the real isolated browser stays alive.
 // Use its verified DevToolsActivePort Browser endpoint for graceful close.
 try{
  const file=join(edgeHome,'DevToolsActivePort');
  if(existsSync(file)){
   const [port,browserPath]=readFileSync(file,'utf8').trim().split(/\r?\n/u);
   const response=await fetch('http://127.0.0.1:'+port+'/json/version',{signal:AbortSignal.timeout(1500)});
   const version=await response.json(),target=new URL(version.webSocketDebuggerUrl);
   assert.equal(target.hostname,'127.0.0.1');assert.equal(target.pathname,browserPath);
   const closing=new WebSocket(target.href);
   await new Promise((ok,fail)=>{closing.addEventListener('open',ok,{once:true});closing.addEventListener('error',fail,{once:true})});
   const closed=new Promise(ok=>closing.addEventListener('close',ok,{once:true}));
   closing.send(JSON.stringify({id:1,method:'Browser.close'}));
   await Promise.race([closed,sleep(2500)]);if(closing.readyState===WebSocket.OPEN)closing.close();
  }
 }catch{/* Already closed, or the endpoint belonged to no live test browser. */}
 for(const ws of sockets)if(ws.readyState===WebSocket.OPEN)ws.close();
 await stop(edge);await stop(host);await sleep(700);
 const actual=realpathSync(home),rel=relative(tempParent,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-completion-')&&statSync(actual).isDirectory());
 try{rmSync(actual,{recursive:true,force:true,maxRetries:8,retryDelay:250})}catch(e){if(!primaryFailure)primaryFailure=e;else console.error('Isolated cleanup failed:',basename(actual))}
}
if(primaryFailure)throw primaryFailure;
