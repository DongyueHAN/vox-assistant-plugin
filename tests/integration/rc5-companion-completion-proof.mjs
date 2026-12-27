import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,existsSync,readFileSync,writeFileSync,realpathSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';

if(process.platform!=='win32'||!process.argv[2]){console.log('SKIP: pass official Windows RC.5 or RC.1 host path');process.exit(0)}
const install=resolve(process.argv[2]),exe=join(install,'DeepSeek Harness.exe'),root=fileURLToPath(new URL('../../',import.meta.url)),cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const holdMs=Number(process.env.VOX_COMPLETION_HOLD_MS??3000);assert.ok(Number.isInteger(holdMs)&&holdMs>=3000&&holdMs<=110000);
const browser=process.argv[3]??join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
assert.ok(existsSync(exe)&&existsSync(browser));
const tempParent=realpathSync(tmpdir()),home=mkdtempSync(join(tempParent,'vox-rc5-completion-')),edgeHome=join(home,'edge');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(?:DSH_|VOX_|NPM_CONFIG_|PNPM_|GIT_CONFIG|GIT_DIR$|GIT_WORK_TREE$|GIT_INDEX_FILE$|GIT_ASKPASS$|SSH_ASKPASS$|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)|TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD/i.test(k)));
const user=join(home,'synthetic-user'),local=join(user,'AppData','Local'),roaming=join(user,'AppData','Roaming'),processTemp=join(user,'tmp');
const manager=join(home,'manager'),store=join(manager,'pnpm-store'),cache=join(manager,'pnpm-cache'),state=join(manager,'pnpm-state'),project=join(home,'profiles','voxproof');
for(const dir of [user,local,roaming,processTemp,manager,store,cache,state])mkdirSync(dir,{recursive:true});
for(const name of ['npmrc','npmrc-global','gitconfig'])writeFileSync(join(user,name),'',{flag:'wx'});
Object.assign(env,{HOME:user,USERPROFILE:user,LOCALAPPDATA:local,APPDATA:roaming,TEMP:processTemp,TMP:processTemp,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_COMPLETION_PROOF:'1',GIT_CONFIG_GLOBAL:join(user,'gitconfig'),GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',npm_config_prefix:project,npm_config_offline:'true',npm_config_ignore_scripts:'true',npm_config_store_dir:store,npm_config_cache:cache,npm_config_userconfig:join(user,'npmrc'),npm_config_globalconfig:join(user,'npmrc-global'),PNPM_HOME:join(manager,'pnpm-home')});
const flags=['--config.store-dir='+store,'--config.cache-dir='+cache,'--config.state-dir='+state,'--config.ignore-scripts=true','--config.offline=true'];
env.VOX_STARTUP_CONFIG=join(home,'voice.json');writeFileSync(env.VOX_STARTUP_CONFIG,'{}');
let host,edge,hostLogs='',entry,primaryFailure;const sockets=[];
const scrub=s=>String(s).replace(/[?&]token=[^\s&"']+/giu,'[redacted]').slice(-1700);
function sync(args,cwd=home){const r=spawnSync(exe,['--expose-internals',cli,...args],{cwd,env,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:8e6});if(r.status!==0)throw Error(scrub(r.error?.message??(r.stderr+'\n'+r.stdout)));return r.stdout.trim()}
function preflightManager(){
 assert.ok(existsSync(join(project,'package.json')),'explicit isolated pnpm manifest required');
 const rt=join(install,'resources','runtime','primary-runtime','dependencies'),node=join(rt,'node','bin','node.exe'),pnpm=join(rt,'pnpm','bin','pnpm.cjs');
 assert.equal(JSON.parse(readFileSync(join(rt,'pnpm','package.json'),'utf8')).version,'11.28.5');
 const pEnv={...env};delete pEnv.ELECTRON_RUN_AS_NODE;
 const call=(...args)=>{const r=spawnSync(node,[pnpm,'--dir='+project,...flags,...args],{cwd:project,env:pEnv,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:8e6});if(r.status!==0)throw Error(scrub(r.error?.message??r.stderr));return resolve(r.stdout.trim())};
 const same=(a,b)=>resolve(a).toLowerCase()===resolve(b).toLowerCase();
 const modules=call('root'),actualStore=call('store','path'),actualCache=call('config','get','cache-dir'),rel=relative(store,actualStore);
 assert.ok(same(modules,join(project,'node_modules'))&&same(actualCache,cache)&&!isAbsolute(rel)&&!rel.startsWith('..'),'bundled pnpm isolation preflight failed');
 console.error('[completion proof pnpm preflight] isolated manifest='+join(project,'package.json')+'; root='+modules+'; store='+actualStore+'; cache='+actualCache);
}
const flag=k=>join(home,k),touch=k=>writeFileSync(flag(k),'1');
async function until(fn,label,ms=25000){const end=Date.now()+ms;while(Date.now()<end){if(existsSync(flag('error')))throw Error(readFileSync(flag('error'),'utf8'));const v=await fn();if(v)return v;await sleep(60)}throw Error('Timed out: '+label+' '+scrub(hostLogs))}
function stop(p){if(!p||p.exitCode!==null||p.signalCode!==null)return Promise.resolve();const end=new Promise(ok=>p.once('close',ok));p.kill();return end}
try{
 const nativeHost=sync(['--version']);assert.ok(['0.3.0-rc.5','0.4.0-rc.1'].includes(nativeHost),'exact supported host required');
 sync(['--profile','voxproof','--from-default-profile','web','--dump-config']);
 preflightManager();sync(['plugin','--profile','voxproof','add','link:'+join(root,'packages','dsh-companion'),...flags],project);
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 const patch=flag('fixture.patch.yml');writeFileSync(patch,[
  '- insert:','    - id: vox-completion-proof','      name: '+JSON.stringify(new URL('./rc5-companion-completion-fixture.mjs',import.meta.url).href),
  '- id: agent-default-model','  config:','    provider: vox-completion-proof','    model: mock',''
 ].join('\n'));
 host=spawn(exe,['--expose-internals',cli,'--profile','voxproof','--patch',patch,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 for(const io of [host.stdout,host.stderr])io.on('data',b=>{hostLogs=(hostLogs+b.toString()).slice(-16000);const m=hostLogs.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u);if(m)entry=m[1]});
 await until(()=>existsSync(flag('ready'))&&entry,'host and synthetic sessions',60000);
 const {a,b,initial}=JSON.parse(readFileSync(flag('ready'),'utf8'));const url=new URL(entry);assert.equal(url.origin,'http://127.0.0.1:'+port);
 const browserEnv={...env};delete browserEnv.ELECTRON_RUN_AS_NODE;
 edge=spawn(browser,['--headless=new','--mute-audio','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
  '--user-data-dir='+edgeHome,'--window-size=1180,900','about:blank'],{cwd:home,env:browserEnv,windowsHide:true,stdio:['ignore','ignore','ignore']});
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
 console.log(JSON.stringify({...JSON.parse(readFileSync(flag('finished'),'utf8')),nativeHost,provider:'local deterministic mock',renderer:'official link / isolated headless Edge',foregroundDifferent:true,wholeAppBackground:true,heldAfterFirstChunkMs:holdMs,ownerViews:2,identicalCompletionCursor:true,unlockedViews:2,successBubbles:2,claimAttempts:finalViews.map(v=>v.claims),bellsByView:finalViews.map(v=>v.sound),scheduledCompletionBells:1,afterReload:0,physicalSpeakerVerified:false}));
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
 // Retain the isolated synthetic proof directory after closing our browser and
  // host. Windows linked bundles can hold a directory briefly; never force a
  // recursive deletion or turn evidence retention into a product failure.
  assert.ok(edge?.exitCode!==null||edge?.signalCode!==null,'test browser launcher not stopped');
  assert.ok(host?.exitCode!==null||host?.signalCode!==null,'test host not stopped');
  console.error('[completion proof] synthetic home retained after process teardown: '+basename(actual));
}
if(primaryFailure)throw primaryFailure;
