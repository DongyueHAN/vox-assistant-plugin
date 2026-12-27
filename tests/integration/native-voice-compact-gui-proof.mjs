
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';import {spawn,spawnSync} from 'node:child_process';import {createServer} from 'node:net';import {setTimeout as wait} from 'node:timers/promises';
const root=fileURLToPath(new URL('../../',import.meta.url)),install=path.resolve(process.argv[2]??''),version=process.argv[3]??'0.4.0-rc.1';
assert.ok(process.platform==='win32'&&['0.4.0-rc.1','0.3.0-rc.5'].includes(version));
const exe=path.join(install,'DeepSeek Harness.exe'),cli=path.join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js'),home=fs.mkdtempSync(path.join(tmpdir(),'vox-native-gui-')),profile='voxnativegui',pd=path.join(home,'profiles',profile),edgeHome=path.join(home,'edge'),cache=path.join(home,'npm-cache');
const spawnEnv={...process.env};
for(const k of Object.keys(spawnEnv))if(/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY|^(DSH_|VOX_|PURPLE_|npm_config)/i.test(k))delete spawnEnv[k];
const env={...spawnEnv,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_NATIVE_GUI_PROOF:'1',VOX_ENGINE_ROOT:process.env.VOX_GUI_ENGINE_ROOT,...(process.env.VOX_GUI_STARTUP_CONFIG?{VOX_STARTUP_CONFIG:process.env.VOX_GUI_STARTUP_CONFIG}:{}),npm_config_cache:cache,npm_config_offline:'true',npm_config_ignore_scripts:'true'};
const edge=path.join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');assert.ok(fs.existsSync(exe)&&fs.existsSync(edge));
const safe=s=>String(s??'').replace(/[?&]token=[^\s&"']+/giu,'[redacted]').slice(-1000);
let host,browser,peer,entry,logs='',failure;
const summary={version,checks:[],virtualMediaOnly:true,mockModel:true};
function sync(args){const res=spawnSync(exe,['--expose-internals',cli,...args],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:8e6});if(res.status!==0)throw Error('DSH setup '+safe(res.stderr));return res.stdout}
async function until(fn,label,ms=30000){const deadline=Date.now()+ms;while(Date.now()<deadline){const v=await fn();if(v)return v;await wait(100)}throw Error('Timeout '+label)}
function stop(child){if(child?.exitCode===null){const done=new Promise(resolve=>child.once('exit',resolve));child.kill();return done}}
try{
 assert.equal(sync(['--version']).trim(),version);sync(['--profile',profile,'--from-default-profile','web','--dump-config']);
 assert.ok(fs.existsSync(path.join(pd,'package.json')));
 const pnroot=path.join(home,'pnpm-store'),pcache=path.join(home,'pnpm-cache'),phome=path.join(home,'pnpm-home');
 for(const d of [pnroot,pcache,phome])fs.mkdirSync(d,{recursive:true});
 const node=path.join(install,'resources','runtime','primary-runtime','dependencies','node','bin','node.exe'),pnpm=path.join(install,'resources','runtime','primary-runtime','dependencies','pnpm','bin','pnpm.cjs');
 const revision=process.env.VOX_GUI_GIT_REVISION;assert.ok(!revision||/^[a-f0-9]{40}$/u.test(revision),'pinned public Git SHA only');
 env.npm_config_prefix=pd;env.PNPM_HOME=phome;env.npm_config_offline=revision?'false':'true';
 const penv={...env};delete penv.ELECTRON_RUN_AS_NODE;
 const flags=['--config.store-dir='+pnroot,'--config.cache-dir='+pcache,'--config.offline='+!revision,'--config.ignore-scripts=true'];
 const pp=(...a)=>{const p=spawnSync(node,[pnpm,'--dir='+pd,...flags,...a],{cwd:pd,env:penv,encoding:'utf8',windowsHide:true});assert.equal(p.status,0,p.stderr);return p.stdout.trim()};
 assert.equal(pp('root').toLowerCase(),path.join(pd,'node_modules').toLowerCase());
 assert.ok(pp('store','path').toLowerCase().startsWith(pnroot.toLowerCase()+path.sep));
 assert.equal(pp('config','get','cache-dir').toLowerCase(),pcache.toLowerCase());
 console.log(JSON.stringify({packageManagerProject:path.join(pd,'package.json'),store:pp('store','path'),cache:pcache,revision:revision??'local linked source'}));
 const spec=n=>revision?'github:DongyueHAN/vox-assistant-plugin#'+revision+'&path:/packages/'+n:'link:'+path.join(root,'packages',n);
 sync(['plugin','--profile',profile,'add',spec('dsh-companion'),spec('dsh-memory'),...flags]);
 if(revision){const m=JSON.parse(fs.readFileSync(path.join(pd,'package.json'),'utf8'));for(const n of ['dsh-companion','dsh-memory'])assert.equal(m.dependencies['@vox/'+n],spec(n));}

 const patch=path.join(pd,'cordis.patch.yml'),original=fs.readFileSync(patch,'utf8').trim();
 const base=original.split(/\r?\n/).filter(line=>line.trim()&&!line.trim().startsWith('#')).join('\n');assert.ok(!base||base==='[]'||base.startsWith('- '));
 fs.writeFileSync(patch,(base&&base!=='[]'?original+'\n':'')+
 ['- insert:','    - id: vox-native-gui-proof','      name: '+JSON.stringify(new URL('./native-voice-gui-fixture.mjs',import.meta.url).href),'- id: agent-default-model','  config:','    provider: vox-native-gui','    model: mock',''].join('\n'));
 const sock=createServer();await new Promise(ok=>sock.listen(0,'127.0.0.1',ok));const port=sock.address().port;await new Promise(ok=>sock.close(ok));
 host=spawn(exe,['--expose-internals',cli,'--profile',profile,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 for(const io of [host.stdout,host.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-24000);const m=logs.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u);if(m)entry=m[1]});
 const ready=await until(()=>fs.existsSync(path.join(home,'ready.json'))&&entry,'mock native fixture',90000);
 const fixture=JSON.parse(fs.readFileSync(path.join(home,'ready.json'),'utf8'));assert.ok(fixture.passed,fixture.error);const [first,second]=fixture.ids;
 const origin='http://127.0.0.1:'+port;assert.equal(new URL(entry).origin,origin);
 browser=spawn(edge,['--headless=new','--disable-sync','--disable-extensions','--disable-component-update','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+edgeHome,'--window-size=1180,900','about:blank'],{cwd:home,env:{...env,...(process.env.VOX_GUI_BROWSER_USERPROFILE?{USERPROFILE:process.env.VOX_GUI_BROWSER_USERPROFILE,HOME:process.env.VOX_GUI_BROWSER_USERPROFILE,LOCALAPPDATA:process.env.VOX_GUI_BROWSER_LOCALAPPDATA,APPDATA:process.env.VOX_GUI_BROWSER_APPDATA}:{})},windowsHide:true,stdio:'ignore'});
 const devFile=path.join(edgeHome,'DevToolsActivePort');await until(()=>fs.existsSync(devFile),'isolated browser');
 const dport=Number(fs.readFileSync(devFile,'utf8').split(/\r?\n/)[0]),targets=await(await fetch('http://127.0.0.1:'+dport+'/json/list')).json(),target=targets.find(t=>t.type==='page');assert.ok(target);
 peer=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,fail)=>{peer.addEventListener('open',ok,{once:true});peer.addEventListener('error',fail,{once:true})});
 let n=0;const pending=new Map();
 function cdp(method,params={}){return new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});peer.send(JSON.stringify({id,method,params}))})}
 peer.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}}else if(m.method==='Fetch.requestPaused'){const q=m.params,allowed=q.request.url.startsWith(origin+'/');void cdp(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:q.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(()=>{})}});
 async function evaluate(expression){const z=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(z.exceptionDetails)throw Error('eval '+z.exceptionDetails.text);return z.result.value}
 const v='e=>!!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&!e.hidden';
 async function click(exp,label,ms=20000){
  try{await until(()=>evaluate('('+v+')('+exp+')'),label,ms)}catch(e){const x=await evaluate(`(()=>{const a=document.querySelector('.vox-purple'),b=document.querySelector('[data-nv=accept]'),c=document.querySelector('.vp-panel'),d=document.querySelector('[data-vox-native-voice]');const meta=e=>e?{present:true,display:getComputedStyle(e).display,visibility:getComputedStyle(e).visibility,rect:[e.offsetWidth,e.offsetHeight],hidden:e.hidden}:null;let chain=[];for(let q=b;q&&chain.length<8;q=q.parentElement)chain.push({tag:q.tagName,cls:q.className,meta:meta(q)});return {chain,shell:a?.dataset.open,consent:meta(b),panel:meta(c),seat:meta(d),preview:[...document.querySelectorAll('button')].map(x=>x.innerText.trim()).filter(x=>/预览|同意|我知道|继续体验|got it/i.test(x)).slice(0,8)}})()`);console.log(JSON.stringify({diagnostic:label,state:x}));throw e;}
  await evaluate('(()=>{const e='+exp+';e.scrollIntoView({block:"center"});return true})()');
  let rect;
  for(let attempt=0;attempt<12;attempt++){
    await wait(100);rect=await evaluate('(()=>{const e='+exp+';if(!e)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return {x,y,hit:!!hit&&(hit===e||e.contains(hit)),hitClass:hit?.className?.toString()?.slice(0,120),hitTag:hit?.tagName}})()');
    if(rect?.hit)break;
  }
  if(!rect?.hit)throw Error('Click target obstructed: '+label+' '+JSON.stringify(rect));
  for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,x:rect.x,y:rect.y,button:'left',clickCount:1});
 }
 const has=(txt)=>evaluate('document.body.innerText.includes('+JSON.stringify(txt)+')');
 const state=()=>evaluate('window.__voxPurpleInstance?.voice()??null');
 const memorySeats=process.env.VOX_GUI_GLOBAL_HISTORY==='1'?1:2;
 const seatFor=id=>'[...document.querySelectorAll(".vox-native-seat button[data-vox-session-id]")].find(e=>e.dataset.voxSessionId==='+JSON.stringify(id)+'&&e.offsetWidth)';
 const panel='document.querySelector(".vox-purple .vp-panel")',shellOpen=()=>evaluate('document.querySelector(".vox-purple").dataset.open==="yes"');
 const control=k=>'document.querySelector(".vox-purple [data-nv='+k+']")';
 const shown=expr=>evaluate('('+v+')('+expr+')');
 const openSettings=async()=>{
   const dialog='document.querySelector("[data-shortcut-modal=settings]")';
   await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:',',code:'Comma',modifiers:3,windowsVirtualKeyCode:188});
   await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:',',code:'Comma',modifiers:3,windowsVirtualKeyCode:188});await wait(400);
   if(!await evaluate('Boolean('+dialog+')')){
     const launch='[...document.querySelectorAll("button")].find(e=>e.offsetWidth&&/^(settings|设置|account menu|account and settings|账户菜单|账号菜单)$/i.test(e.getAttribute("aria-label")??""))';
     await click(launch,'native settings launcher');
     if(!await evaluate('Boolean('+dialog+')'))await click('[...document.querySelectorAll("[role=menuitem],button")].find(e=>e.offsetWidth&&/^(Settings|设置)/i.test(e.textContent.trim())&&(e.getAttribute("role")==="menuitem"||e.closest("[role=menu]")))','native settings menu');
   }
   const settingsNav='[...document.querySelectorAll("[data-shortcut-modal=settings] nav button")].find(e=>e.textContent.trim()==="小紫语音配置")';
   await click(settingsNav,'voice settings section');
 };
 const closeSettings=async()=>{await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await until(()=>evaluate('!document.querySelector("[data-shortcut-modal=settings]")'),'settings closed')};
 const chooseClassic=async()=>{
   const sel='document.querySelector("[data-shortcut-modal=settings] select[aria-label=语音交互模式]")';
   await click(sel,'mode select');
   await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35});
   await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   await until(()=>evaluate(sel+'.value==="classic"'),'classic selected');
 };
 const outside=async()=>{
   const point=await evaluate('(()=>{for(let y=160;y<innerHeight-50;y+=50)for(let x=innerWidth*.6;x>50;x-=50){const e=document.elementFromPoint(x,y);if(e&&!e.closest(".vox-purple,[data-vox-native-voice],button,a,input,textarea,[contenteditable],[role=button]"))return {x,y}}return null})()');
   assert.ok(point,'outside non-control hit');for(const type of ['mousePressed','mouseReleased'])await cdp('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
 };
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});await cdp('Page.navigate',{url:entry});
 await until(()=>evaluate('Boolean(window.__voxPurpleBridge && window.__voxPurpleInstance)'), 'native plugin client');
 const preview='[...document.querySelectorAll("button")].find(e=>/同意|知道了|继续使用|got it/i.test(e.innerText.trim())&&e.offsetWidth)';
 if(await evaluate('Boolean('+preview+')')){await click(preview,'preview notice');await wait(250)}
 await until(async()=>await evaluate('window.__voxPurpleBridge.navigate('+JSON.stringify(first)+')')===true,'native navigate first');
 await until(()=>evaluate('(()=>{let s;const off=window.__voxPurpleBridge.subscribe(v=>s=v);off();return s?.activeId=== '+JSON.stringify(first)+'&&s.sessions.some(r=>r.id==='+JSON.stringify(first)+')})()'),'first real session loaded');
 const measure=async()=>{
   const geom=await evaluate('(()=>{const v=[...document.querySelectorAll(".vox-native-seat button")].find(e=>e.offsetWidth),m=[...document.querySelectorAll(".vox-session-controls")].find(e=>e.offsetWidth&&e.querySelectorAll("button[role=switch]").length==='+memorySeats+');if(!v||!m)return null;return [...m.querySelectorAll("button[role=switch]"),v].map(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return {x:r.x,y:r.y,w:r.width,h:r.height,font:c.fontSize,padding:c.padding,border:c.borderWidth}})})()');
   assert.ok(geom?.length===memorySeats+1);assert.ok(geom.every(r=>Math.abs(r.h-geom[0].h)<=1&&r.font===geom[0].font&&r.padding===geom[0].padding&&r.border===geom[0].border));
   for(let i=0;i<geom.length;i++)for(let j=i+1;j<geom.length;j++){const a=geom[i],b=geom[j];assert.ok(a.x+a.w<=b.x+.5||b.x+b.w<=a.x+.5||a.y+a.h<=b.y+.5||b.y+b.h<=a.y+.5,'controls overlap')}
   return geom
 };
 await until(()=>evaluate('Boolean('+seatFor(first)+') && [...document.querySelectorAll(".vox-session-controls button[role=switch]")].filter(e=>e.offsetWidth).length>='+memorySeats),'actual memory + microphone seats');
 summary.wide=await measure();
 await cdp('Emulation.setDeviceMetricsOverride',{width:520,height:900,deviceScaleFactor:1,mobile:false});await wait(350);
 summary.narrow=await measure();await cdp('Emulation.clearDeviceMetricsOverride');await wait(350);
 summary.checks.push('native memory/microphone controls equal height/font/padding/border and no overlap at wide/narrow');
 await click(seatFor(first),'original compact microphone');await until(shellOpen,'panel open');await wait(300);
 fs.writeFileSync(path.join(home,'compact-panel.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
 assert.equal((await state()).mic,false);
 assert.match(await evaluate(control('id')+'.textContent'),/验收|语音|合成/u);
 for(const k of ['绑定当前会话','新建原生小紫会话','语音由聊天页控制。','语音交互模式','本机唤醒待命'])assert.ok(!await evaluate(panel+'.innerText.includes('+JSON.stringify(k)+')'));
 assert.equal(await evaluate('document.querySelectorAll(".vox-native-seat button").length<=2'),true);
 await evaluate(control('primary')+'.click()');assert.equal(await shown(control('confirmation')),false);
 await click(control('primary'),'request consent');assert.equal(await shown(control('confirmation')),true);
 await evaluate(control('confirm')+'.click()');assert.equal((await state()).mic,false);
 await click(control('cancel'),'cancel consent');assert.equal(await shown(control('confirmation')),false);assert.equal((await state()).mic,false);
 await click(control('primary'),'request second consent');await outside();await until(async()=>!(await shellOpen()),'outside click collapse');assert.equal((await state()).mic,false);
 await click(seatFor(first),'reopen after outside click');assert.equal(await shown(control('confirmation')),false);
 summary.checks.push('bound title, compact panel, explicit trusted-only confirm, cancel, outside clears pending');
 // Real native settings page, global wake preference does not start capture.
 await outside();await until(async()=>!(await shellOpen()),'collapse before settings');await openSettings();
 assert.equal(await evaluate('document.querySelector("[data-shortcut-modal=settings]").innerText.includes("本机唤醒待命")'),true);
 const offCard=id=>'document.querySelector("[data-shortcut-modal=settings] button[data-vox-pet-skin='+id+']")';
 assert.equal(await evaluate('document.querySelectorAll("[data-shortcut-modal=settings] [role=radiogroup][aria-label=独立桌宠皮肤] button").length'),3);
 if(process.env.VOX_GUI_REQUIRE_FISH==='1')await until(()=>evaluate(offCard('fish')+'.querySelector("img")?.naturalWidth===1024'),'local fish preview available before independent launch');
 await click(offCard('fish'),'choose fish preference without launching');assert.equal((await state()).mic,false);
 await click(offCard('classic'),'restore classic before launch');assert.equal((await state()).mic,false);
 summary.checks.push('three settings preview cards; preference never starts microphone or launches a pet');

 const wake='document.querySelector("[data-shortcut-modal=settings] input[aria-label=本机唤醒待命]")';
 assert.equal(await evaluate(wake+'.checked'),false);await click(wake,'enable global wake preference');assert.equal(await evaluate(wake+'.checked'),true);assert.equal((await state()).mic,false);
 assert.equal(await evaluate('localStorage.getItem("voxPurple.native.wake")'), 'on');
 await closeSettings();await click(seatFor(first),'inspect wake mode confirmation');await click(control('primary'),'wake consent');
 assert.match(await evaluate(control('confirm-text')+'.textContent'),/本机唤醒待命/);await click(control('cancel'),'do not admit wake');assert.equal((await state()).mic,false);
 await outside();await openSettings();await click(wake,'disable wake preference');await chooseClassic();assert.equal(await evaluate('localStorage.getItem("voxPurple.native.duplex")'),'classic');
 summary.checks.push('true settings global wake preference default-off, explicit confirmation only; direct/classic setting persisted');
 fs.writeFileSync(path.join(home,'compact-settings.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
 const old='[...document.querySelectorAll("[data-shortcut-modal=settings] button")].find(e=>e.textContent.trim()==="读取最近旧记录")';await click(old,'read legacy readonly');
 await until(()=>evaluate('Boolean([...document.querySelectorAll("[data-shortcut-modal=settings] details")].find(x=>x.textContent.includes("合成旧语音")) )'),'old row');
 const privateOpen='[...document.querySelectorAll("[data-shortcut-modal=settings] button")].find(e=>e.textContent.trim()==="打开私有单轮设置")';
 await click(privateOpen,'mount private single turn without starting');
 await until(()=>evaluate('Boolean(document.querySelector(".vox-private-single-turn [data-live=start]"))'),'private controller in settings');
 assert.equal((await state()).mic,false);
 const privateClose='[...document.querySelectorAll("[data-shortcut-modal=settings] button")].find(e=>e.textContent.trim()==="退出私有单轮并关麦")';
 await click(privateClose,'exit private mode');summary.checks.push('legacy history and private exception settings still accessible, no automatic mic');
 await closeSettings();await click(seatFor(first),'bind same after settings');await click(control('primary'),'direct start consent');
 await click(control('confirm'),'confirm synthetic microphone');await until(async()=>Boolean((await state())?.mic),'real browser virtual microphone',70000);
 assert.equal(await evaluate(control('primary')+'.textContent'),'关麦');
 await outside();await until(async()=>!(await shellOpen()),'active panel outside collapse');assert.equal((await state()).mic,true);
 await click(seatFor(first),'reopen active voice');await click(control('primary'),'stop via primary button');await until(async()=>!(await state())?.mic,'virtual microphone stopped');
 assert.equal(await evaluate(control('primary')+'.textContent'),'开启语音');summary.checks.push('real virtual microphone explicit start; outside collapse continues; same action stops');
 await click(control('primary'),'pending authorization before session switch');await until(async()=>await evaluate('window.__voxPurpleBridge.navigate('+JSON.stringify(second)+')')===true,'native open second');
 await until(()=>evaluate('(()=>{let s;const off=window.__voxPurpleBridge.subscribe(v=>s=v);off();return s?.activeId=== '+JSON.stringify(second)+'})()'),'second session projection');
 await click(seatFor(second),'second compact seat');assert.equal(await shown(control('confirmation')),false);assert.equal((await state()).mic,false);summary.checks.push('switch native session clears capture and pending authorization');
 // D2 default: actual hidden tab shuts off the synthetic capture.
 await click(control('primary'),'second direct consent');await click(control('confirm'),'second virtual microphone');
 await until(async()=>Boolean((await state())?.mic),'second fake microphone',70000);
 const other=await cdp('Target.createTarget',{url:'about:blank'});await cdp('Target.activateTarget',{targetId:other.targetId});
 await until(()=>evaluate('document.hidden'),'actual hidden browser tab');await until(async()=>!(await state())?.mic,'D2 default stops after hide');
 await cdp('Target.activateTarget',{targetId:target.id});await cdp('Target.closeTarget',{targetId:other.targetId});await until(()=>evaluate('!document.hidden'),'visible again');
 assert.equal((await state()).mic,false);summary.checks.push('D2 actual tab hiding shuts mic and showing never restores it by default');
 if(process.env.VOX_GUI_STARTUP_CONFIG){
   await click(control('pet'),'open actual desktop pet');
   await until(async()=>!(await shellOpen())&&await evaluate('document.querySelector(".vp-launch").hidden'),'only healthy visible pet closes panel',25000);
   assert.equal((await state()).mic,false);
   await click(seatFor(second),'reopen panel from native seat with pet visible');
   await click(control('primary'),'pet native voice consent');await click(control('confirm'),'pet-linked virtual microphone');
   await until(async()=>Boolean((await state())?.mic),'pet linked fake mic',70000);
   await outside();await until(async()=>!(await shellOpen()),'collapse without mic loss');await openSettings();
   const card=id=>'document.querySelector("[data-shortcut-modal=settings] button[data-vox-pet-skin='+id+']")';
   await until(()=>evaluate('document.querySelector("[data-shortcut-modal=settings]").innerText.includes("原立绘已核验并在桌宠加载")'),'real classic renderer reports verified art');
   if(process.env.VOX_GUI_REQUIRE_FISH==='1'){
     await until(()=>evaluate('document.querySelector("[data-shortcut-modal=settings]").innerText.includes("图集已核验并在桌宠加载")'),'real external fish renderer decoded pinned atlas');
     await until(()=>evaluate(card('fish')+'.querySelector("img")?.naturalWidth===1024'),'actual local fish preview loaded');
   }
   for(const id of ['fish','blob','classic']){
     await click(card(id),'skin selection '+id);assert.equal(await evaluate(card(id)+'.getAttribute("aria-checked")'), 'true');
     assert.equal((await state()).mic,true);
     assert.equal(await evaluate('localStorage.getItem("voxPurple.native.petSkin")'),id);
   }
   summary.checks.push('actual external art reports and three visual skin cards; changes preserve active virtual microphone');
   const bg='document.querySelector("[data-shortcut-modal=settings] input[aria-label=本次后台收音]")';
   assert.equal(await evaluate(bg+'.checked'),false);assert.equal(await evaluate(bg+'.disabled'),false);
   await click(bg,'explicit per-run background opt-in');assert.equal(await evaluate(bg+'.checked'),true);
   const other2=await cdp('Target.createTarget',{url:'about:blank'});await cdp('Target.activateTarget',{targetId:other2.targetId});
   await until(()=>evaluate('document.hidden'),'actual hidden with opt-in');await wait(500);assert.equal((await state()).mic,true);
   await cdp('Target.activateTarget',{targetId:target.id});await cdp('Target.closeTarget',{targetId:other2.targetId});await until(()=>evaluate('!document.hidden'),'visible after opt-in test');
   await closeSettings();await click(seatFor(second),'reopen native bound control');await click(control('pet'),'close actual desktop pet');
   await until(()=>evaluate('!document.querySelector(".vp-launch").hidden'),'embedded restored');
   await until(async()=>!(await state())?.mic,'pet closure stops mic');
   await outside();await until(async()=>!(await shellOpen()),'panel closed after pet closure');await openSettings();
   assert.equal(await evaluate(bg+'.checked'),false);assert.equal(await evaluate(bg+'.disabled'),true);
   await closeSettings();summary.checks.push('actual healthy pet + explicit settings opt-in preserves hidden capture; pet close restores embedded, stops mic and forgets permission')
 }
 summary.passed=true;console.log(JSON.stringify(summary));

}catch(e){failure=e;console.log(JSON.stringify({...summary,passed:false,error:safe(e?.message),hostDiagnostics:safe(logs)}));process.exitCode=1}
finally{try{peer?.close()}catch{};await stop(browser);await stop(host)}
