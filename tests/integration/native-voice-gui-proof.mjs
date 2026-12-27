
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
 const npmCli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
 const prefix=spawnSync(process.execPath,[npmCli,'--prefix',pd,'--cache',cache,'prefix'],{cwd:pd,env,encoding:'utf8',windowsHide:true});assert.equal(prefix.status,0);assert.equal(fs.realpathSync(prefix.stdout.trim()).toLowerCase(),fs.realpathSync(pd).toLowerCase());
 env.npm_config_prefix=pd;
 sync(['plugin','--profile',profile,'add','link:'+path.join(root,'packages','dsh-companion'),'link:'+path.join(root,'packages','dsh-memory'),'--offline']);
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
 const seat='[...document.querySelectorAll("[aria-label=\\\"绑定原生会话语音\\\"]")].find(e=>e.offsetWidth)';
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});await cdp('Page.navigate',{url:entry});
 await until(()=>evaluate('Boolean(window.__voxPurpleBridge && window.__voxPurpleInstance)'), 'native plugin client');
 const preview='[...document.querySelectorAll("button")].find(e=>/同意|我知道了|继续体验|got it/i.test(e.innerText.trim())&&e.offsetWidth)';
 if(await evaluate('Boolean('+preview+')')){await click(preview,'preview notice');await wait(250)}
 await until(async()=>await evaluate('window.__voxPurpleBridge.navigate('+JSON.stringify(first)+')')===true,'native navigate first');
 await click(seat,'native header voice control');summary.checks.push('native-seat-bound');
 assert.equal(await has('小紫工作台'),false);
 assert.equal(await has('选模型'),false);
 if(!process.env.VOX_GUI_PET_ONLY){
 await click('document.querySelector("[data-nv=accept]").closest("label")','explicit consent');
 // Classic avoids external Python dependency; actual classic Worker initialization.
 await evaluate('(()=>{const e=document.querySelector(".vp-live .vp-voice-config select");if(e)e.value="classic";return !!e})()');
 await click('document.querySelector(".vp-live [data-live=start]")','start virtual microphone');
 await until(async()=>Boolean((await state())?.mic),'real browser virtual microphone',70000);
 summary.checks.push('virtual mic with local worker');
 await click('document.querySelector(".vox-purple [data-vox=close]")','collapse panel');
 assert.equal((await state()).mic,true);summary.checks.push('D1 collapse preserves mic');
 await click(seat,'reopen same native session');
 await click('document.querySelector("[data-nv=stop]")','explicit stop');
 await until(async()=>!(await state())?.mic,'mic stop');summary.checks.push('explicit microphone stop');
 await click('document.querySelector(".vox-purple [data-vox=close]")','close old native settings before switching');
 await until(async()=>await evaluate('window.__voxPurpleBridge.navigate('+JSON.stringify(second)+')')===true,'native navigate second');
 await until(()=>evaluate('(()=>{let s;const off=window.__voxPurpleBridge.subscribe(v=>s=v);off();return s?.activeId=== '+JSON.stringify(second)+'})()'),'second active native view');
 const secondSeat='[...document.querySelectorAll("[data-vox-session-id]")].find(e=>e.dataset.voxSessionId=== '+JSON.stringify(second)+'&&e.offsetWidth)';
 await click(secondSeat,'bind second session');await until(()=>evaluate('document.querySelector("[data-nv=id]").textContent.endsWith('+JSON.stringify(second.slice(-12))+')'),'second binding');
 assert.equal(await evaluate('document.querySelector("[data-nv=accept]").checked'),false);summary.checks.push('new binding must consent again');
 // A second actual browser tab backgrounds the owner. No pet opt-in yet.
 await click('document.querySelector("[data-nv=accept]").closest("label")','second explicit consent');
 await click('document.querySelector(".vp-live [data-live=start]")','second virtual microphone');
 await until(async()=>Boolean((await state())?.mic),'second real virtual microphone',70000);
 const other=await cdp('Target.createTarget',{url:'about:blank'});await cdp('Target.activateTarget',{targetId:other.targetId});
 await until(()=>evaluate('document.hidden'),'real tab hide',15000);
 await until(async()=>!(await state())?.mic,'D2 hidden stops virtual mic');summary.checks.push('D2 actual tab hiding stops mic');
 await cdp('Target.activateTarget',{targetId:target.id});await cdp('Target.closeTarget',{targetId:other.targetId});
 await until(()=>evaluate('!document.hidden'),'owner visible again');
 assert.equal((await state()).mic,false);summary.checks.push('return never reopens mic');
 }
 const data=await evaluate('fetch("/dsh-purple-live/v1/dsh/history",{credentials:"same-origin"}).then(r=>r.ok?r.json():null)');
 assert.ok(data?.rows?.some(r=>r.user==='合成旧记录测试'&&r.assistant==='合成旧语音答复'));summary.checks.push('read-only legacy history API remains reachable');
 if(process.env.VOX_GUI_SETTINGS_ONLY==='1'){
   await click('document.querySelector(".vox-purple [data-vox=close]")','hide embedded control before settings');
   const dialog='document.querySelector(\'[data-shortcut-modal="settings"]\')';
   await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:',',code:'Comma',modifiers:3,windowsVirtualKeyCode:188});
   await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:',',code:'Comma',modifiers:3,windowsVirtualKeyCode:188});
   await wait(500);
   if(!await evaluate('Boolean('+dialog+')')){
      const trigger='[...document.querySelectorAll("button")].find(e=>e.offsetWidth&&/^(settings|设置|account menu|account and settings|账户菜单|账号菜单)$/i.test(e.getAttribute("aria-label")??""))';
      await click(trigger,'native settings launcher');
      if(!await evaluate('Boolean('+dialog+')'))await click('[...document.querySelectorAll("[role=menuitem],button")].find(e=>e.offsetWidth&&/^(Settings|设置)/i.test(e.textContent.trim())&&(e.getAttribute("role")==="menuitem"||e.closest("[role=menu]")))','settings menu');
   }
   const settingsNav='[...document.querySelectorAll("[data-shortcut-modal=settings] nav button")].find(e=>e.textContent.trim()==="小紫语音")';
   await click(settingsNav,'new voice settings section');
   await click('[...document.querySelectorAll("button")].find(e=>e.offsetWidth&&e.textContent.trim()==="读取最近旧记录")','read old history');
   await until(()=>evaluate('document.querySelector("[data-shortcut-modal=settings] details")?.textContent.includes("合成旧记录测试")'),'old synthetic row rendered');
   const detail='[...document.querySelectorAll("[data-shortcut-modal=settings] details")].find(e=>e.textContent.includes("合成旧记录测试")).querySelector("summary")';
   await click(detail,'expand old read-only row');assert.equal(await has('合成旧语音答复'),true);summary.checks.push('actual settings read-only old record visible');
   await click('[...document.querySelectorAll("button")].find(e=>e.offsetWidth&&e.textContent.trim()==="打开私有单轮设置")','open optional private mode settings');
   await until(()=>evaluate('Boolean(document.querySelector(".vox-private-single-turn [data-dsh-voice=provider]"))'),'legacy private picker mounted');
   assert.equal(await evaluate(`Array.from(document.querySelectorAll('.vox-private-single-turn [aria-label]')).find(e=>e.getAttribute('aria-label')==='原生会话与记忆')?.checked`),false);
   assert.equal(await evaluate(`Array.from(document.querySelectorAll('.vox-private-single-turn [aria-label]')).find(e=>e.getAttribute('aria-label')==='原生会话与记忆')?.closest('label').hidden`),true);
   assert.equal((await state()).mic,false);summary.checks.push('actual optional private-only settings cannot enable retention; no automatic mic');
   await click('[...document.querySelectorAll("button")].find(e=>e.offsetWidth&&e.textContent.trim()==="退出私有单轮并关麦")','close private mode');
 }
 if(process.env.VOX_GUI_STARTUP_CONFIG){
   await wait(800);
   await click('document.querySelector("[data-nv=pet]")','explicit start independent pet');
   try{await until(()=>evaluate('document.querySelector("[data-nv=pet]").textContent.includes("关闭")&&document.querySelector(".vp-launch").hidden'),'integrated pet visible',30000)}catch(e){console.log(JSON.stringify({petDiagnostic:await evaluate('(()=>{let e=document.querySelector("[data-nv=pet]");return {status:e?.dataset.status,button:e?.textContent,hidden:document.querySelector(".vp-launch")?.hidden,voice:window.__voxPurpleInstance?.voice()?.active}})()')}));throw e}
   summary.checks.push('actual authenticated pet-control and mutually exclusive embedded avatar');
   assert.equal(await evaluate('document.querySelector("[data-nv=background]").disabled'),false);
   if(process.env.VOX_GUI_PET_MEDIA==='1'){
     await click('document.querySelector("[data-nv=accept]").closest("label")','pet-bound explicit mic consent');
     await click('document.querySelector("[data-nv=background]").closest("label")','one-time background consent');
     assert.equal(await evaluate('document.querySelector("[data-nv=background]").checked'),true);
     await evaluate('(()=>{const e=document.querySelector(".vp-live .vp-voice-config select");if(e)e.value="classic";return !!e})()');
     await click('document.querySelector(".vp-live [data-live=start]")','pet-bound virtual mic');
     await until(async()=>Boolean((await state())?.mic),'pet-bound native voice lease starts mic',70000);
     summary.checks.push('pet-lease owner starts virtual mic');
     const behind=await cdp('Target.createTarget',{url:'about:blank'});await cdp('Target.activateTarget',{targetId:behind.targetId});
     await until(()=>evaluate('document.hidden'),'actual background with pet',15000);await wait(800);
     assert.equal((await state()).mic,true);summary.checks.push('explicit visible pet background opt-in sustains mic');
     await cdp('Target.activateTarget',{targetId:target.id});await cdp('Target.closeTarget',{targetId:behind.targetId});
     await until(()=>evaluate('!document.hidden'),'visible pet owner again');
   }
   await click('document.querySelector("[data-nv=pet]")','stop independent pet');
   await until(()=>evaluate('!document.querySelector(".vp-launch").hidden'),'embedded restored after pet exits');
   await until(async()=>!(await state())?.mic,'pet disconnect revokes owned virtual mic');summary.checks.push('pet close restores embedded without mic');
   if(process.env.VOX_GUI_PET_MEDIA==='1'){
     await wait(1800);
     await click('document.querySelector("[data-nv=pet]")','manually reopen pet');
     await until(()=>evaluate('document.querySelector(".vp-launch").hidden'),'pet visible again');
     assert.equal((await state()).mic,false);assert.equal(await evaluate('document.querySelector("[data-nv=background]").checked'),false);
     summary.checks.push('pet reconnection never restores microphone/background consent');
     await click('document.querySelector("[data-nv=pet]")','final pet stop');
   }
 }
 summary.passed=true;console.log(JSON.stringify(summary));
}catch(e){failure=e;console.log(JSON.stringify({...summary,passed:false,error:safe(e?.message),hostDiagnostics:safe(logs)}));process.exitCode=1}
finally{try{peer?.close()}catch{};await stop(browser);await stop(host)}
