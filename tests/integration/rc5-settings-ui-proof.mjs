// Windows installed RC.5 Web UI acceptance with an isolated disposable Edge
// profile and native owner settings RPC. Never uses the daily browser/profile.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,rmSync,realpathSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';

if(process.platform!=='win32'||!process.argv[2]){console.log('SKIP: pass installed Windows RC.5 path');process.exit(0)}
const root=fileURLToPath(new URL('../../',import.meta.url)),install=resolve(process.argv[2]),exe=join(install,'DeepSeek Harness.exe');
const cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const browser=process.argv[3]??join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
assert.ok(existsSync(exe)&&existsSync(browser),'installed RC.5 and Edge required');
const tempParent=realpathSync(tmpdir()),home=mkdtempSync(join(tempParent,'vox-rc5-memory-proof-')),edgeHome=join(home,'isolated-edge');
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',VOX_LOCAL_MEMORY_PROOF:'1',VOX_PROOF_PHASE:'ui-fixture',npm_config_offline:'true',npm_config_ignore_scripts:'true'};
for(const k of Object.keys(env))if(/(TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_(?:STARTUP_CONFIG|ENGINE_ROOT|RENDER_ASSETS|DUPLEX_HOME|SPEECH_STREAM)$)/i.test(k))delete env[k];
let host,edge,ws,hostLogs='',entry,primaryFailure;
const scrub=text=>String(text).replace(/[?&]token=[^\s&"']+/giu,'[isolated-token]').slice(-2100);
function sync(args){const r=spawnSync(exe,['--expose-internals',cli,...args],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:90000,maxBuffer:8e6});
 if(r.status!==0)throw Error('Isolated RC.5 setup failed: '+scrub(r.stderr??r.error))}
async function until(fn,label,ms=25000){
 const end=Date.now()+ms;let value;
 while(Date.now()<end){value=await fn();if(value)return value;await sleep(100)}
 throw Error('Timed out: '+label);
}
function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return Promise.resolve();
 const done=new Promise(ok=>child.once('close',ok));child.kill();return done;
}
try{
 sync(['--profile','voxproof','--from-default-profile','web','--dump-config']);
 sync(['plugin','--profile','voxproof','add','link:'+join(root,'packages','dsh-memory'),'--offline']);
 // Production ConfigEditor intentionally refuses argv overlays. Preserve the
 // official local link install and append synthetic fixture rows to this
 // disposable profile's native patch sequence, not the shared HOME layer.
 const patch=join(home,'profiles','voxproof','cordis.patch.yml');
 const original=readFileSync(patch,'utf8').replace(/^\uFEFF/u,'');
 const meaningful=original.split(/\r?\n/u).filter(line=>line.trim()&&!line.trim().startsWith('#'));
 const empty=meaningful.length===0||meaningful.length===1&&/^\s*\[\s*\]\s*(?:#.*)?$/u.test(meaningful[0]);
 if(!empty)assert.match(meaningful[0],/^-\s/u,'official link patch is expected to be a YAML sequence');
 const baseRows=empty?original.split(/\r?\n/u).filter(line=>!line.trim()||line.trim().startsWith('#')).join('\n').trimEnd():original.trimEnd();
 writeFileSync(patch,(baseRows?baseRows+'\n':'')+[
  '- insert:', '    - id: vox-ui-proof','      name: '+JSON.stringify(new URL('./rc5-memory-fixture.mjs',import.meta.url).href),
  '    - id: preset-vox-memory-proof',"      name: '@deepseek-ai/dsh-agent-preset'",'      config:','        id: vox-companion','        name: Xiaozi','        plugins: []',
  '- id: agent-default-model','  config:','    provider: vox-proof','    model: mock','',
 ].join('\n'));
 const socket=createServer();await new Promise(ok=>socket.listen(0,'127.0.0.1',ok));const port=socket.address().port;await new Promise(ok=>socket.close(ok));
 host=spawn(exe,['--expose-internals',cli,'--profile','voxproof','--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:home,env:{...env,VOX_PROOF_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']});
 for(const io of [host.stdout,host.stderr])io.on('data',b=>{
  hostLogs=(hostLogs+b.toString()).slice(-16000);
  const match=hostLogs.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u);
  if(match)entry=match[1];
 });
 const seeded=join(home,'ui-fixture.json');
 await until(()=>existsSync(seeded)&&entry,'fixture and local entry URL',60000);
 const proof=JSON.parse(readFileSync(seeded,'utf8'));assert.ok(proof.passed,proof.error);console.log('isolated host fixture ready');
 const url=new URL(entry);assert.equal(url.origin,'http://127.0.0.1:'+port);assert.ok(url.searchParams.has('token'),'temporary web login token absent');

 // No shared browser state or external browser traffic. The CDP endpoint and
 // actual app are both loopback-only; no production model/authentication data.
 edge=spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
  '--user-data-dir='+edgeHome,'--window-size=1180,900','about:blank'],{cwd:home,env,windowsHide:true,stdio:['ignore','ignore','ignore']});
 const devFile=join(edgeHome,'DevToolsActivePort');await until(()=>existsSync(devFile),'isolated browser debug port');
 const debugPort=Number(readFileSync(devFile,'utf8').split(/\r?\n/u)[0]);assert.ok(Number.isSafeInteger(debugPort)&&debugPort>0);
 const targets=await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();
 const target=targets.find(t=>t.type==='page'&&t.url==='about:blank');assert.ok(target);
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,fail)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',fail,{once:true})});
 let nextId=0;const pending=new Map();
 ws.addEventListener('message',event=>{
  const m=JSON.parse(event.data);
  if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.fail(Error(m.error.message)):p.ok(m.result)}
  if(m.method==='Fetch.requestPaused'){
   const request=m.params,allowed=request.request.url.startsWith('http://127.0.0.1:'+port+'/');
   void cdp(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:request.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(()=>{});
  }
 });
 function cdp(method,params={}){
  const id=++nextId;return new Promise((ok,fail)=>{pending.set(id,{ok,fail});ws.send(JSON.stringify({id,method,params}))});
 }
 async function evaluate(expression){
  const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails)throw Error('DOM evaluation failed: '+(r.exceptionDetails.text??'unknown'));
  return r.result.value;
 }
 await cdp('Page.enable');await cdp('Runtime.enable');
 await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 await cdp('Page.navigate',{url:entry});
 const visible="e=>!!(e&&e.getClientRects().length&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height)";
 async function find(expr,label,ms=25000){try{return await until(()=>evaluate('Boolean('+expr+')'),label,ms)}catch(e){console.log(JSON.stringify(await evaluate(`(()=>({body:document.body.innerText.slice(0,1000),menus:[...document.querySelectorAll('[role="menuitem"],[role="menu"]')].map(e=>({role:e.getAttribute('role'),text:e.innerText})).slice(0,20)}))()`)));throw e}}
 async function point(expr,label){
  await find(expr,label);
  const r=await evaluate(`(()=>{const el=(${expr});el.scrollIntoView({block:'center',inline:'nearest'});
   const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
   return{x,y,hit:hit===el||el.contains(hit),disabled:!!el.disabled}})()`);
  if(!r.hit||r.disabled){const details=await evaluate(`(()=>({body:document.body.innerText.slice(0,1000),buttons:Array.from(document.querySelectorAll('button')).filter(e=>e.getClientRects().length).map(e=>({text:e.innerText,aria:e.getAttribute('aria-label'),disabled:e.disabled})).slice(0,35),hit:document.elementFromPoint(${r.x},${r.y})?.outerHTML.slice(0,300)}))()`);console.log(JSON.stringify(details));}
  assert.ok(r.hit&&!r.disabled,'Element is not pointer-clickable: '+label);return r;
 }
 async function click(expr,label){
  const {x,y}=await point(expr,label);
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
  await sleep(80);
 }
 async function key(type,key,code,modifiers,windowsVirtualKeyCode){return cdp('Input.dispatchKeyEvent',{type,key,code,modifiers,windowsVirtualKeyCode})}
 const buttons=(selector,matcher)=>`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>(${visible})(e)&&(${matcher})(e))`;
 const exact=(selector,label)=>buttons(selector,`e=>e.textContent.trim()===${JSON.stringify(label)}`);
 await find('document.querySelector("#root")?.children.length','native Web app boot',45000);console.log('native web booted');
 const dialog='document.querySelector(\'[data-shortcut-modal="settings"]\')';
 // Web settings command (Ctrl+Alt+,) or native settings launcher fallback.
 await sleep(1500);
 // A fresh isolated Web profile shows the native preview notice first.
 const preview=buttons('button',`e=>/^(继续|Continue)$/i.test(e.textContent.trim())`);
 if(await evaluate('Boolean('+preview+')')&&await evaluate(`/预览版说明|preview notice|preview version/i.test(document.body.innerText)`)){await click(preview,'isolated preview notice');await sleep(600);}
 await key('keyDown',',','Comma',3,188);await key('keyUp',',','Comma',3,188);await sleep(500);
 if(!await evaluate('Boolean('+dialog+')')){
  const trigger=buttons('button',`e=>/^(settings|设置|account menu|account and settings|账户菜单|账号菜单)$/i.test(e.getAttribute('aria-label')??'')`);
  await click(trigger,'native settings launcher');
  if(!await evaluate('Boolean('+dialog+')'))await click(buttons('[role="menuitem"],button',`e=>/^(Settings|设置)/i.test(e.textContent.trim())&&(e.getAttribute('role')==='menuitem'||e.closest('[role="menu"]'))`),'settings menu item');
 }
 const nav=buttons('[data-shortcut-modal="settings"] nav button',`e=>/^(Vox Memory|小紫记忆)$/i.test(e.textContent.trim())`);
 await click(nav,'installed Vox Memory settings section');
 await find('document.querySelector(".vox-memory-page")?.innerText.includes("合成编辑第一条")','native owner memory rows');console.log('real settings rows rendered');
 const record=(value)=>`Array.from(document.querySelectorAll('.vox-memory-item')).find(e=>e.querySelector('.vox-memory-text')?.textContent===${JSON.stringify(value)})`;
 const control=(value,label)=>`Array.from((${record(value)})?.querySelectorAll('button')??[]).find(e=>e.textContent.trim()===${JSON.stringify(label)})`;
 const textField=value=>`(${record(value)})?.querySelector('textarea[aria-label="纠正后的记忆原文"]')`;
 async function geometry(value,width){
  const measurements=await evaluate(`(()=>{const item=(${record(value)}),next=(${record('合成编辑第二条')}),box=item?.querySelector('.vox-memory-editor');
   const rect=e=>{const r=e.getBoundingClientRect();return{top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height,width:r.width}};
   return{viewport:innerWidth,editor:rect(box),textarea:rect(box.querySelector('textarea')),save:rect((${control(value,'保存纠正')})),cancel:rect((${control(value,'取消')})),next:rect(next),item:rect(item),computedHeight:getComputedStyle(box).height}})()`);
  assert.ok(measurements.editor.height>=measurements.textarea.height+measurements.save.height,'editor must take real flow height');
  assert.ok(measurements.editor.bottom<=measurements.item.bottom+1);
  assert.ok(measurements.textarea.bottom<=measurements.save.top+1);
  assert.ok(measurements.save.bottom<=measurements.next.top+1&&measurements.cancel.bottom<=measurements.next.top+1,'buttons must not overlay next row');
  assert.ok(measurements.viewport<=width+5);return{width:measurements.viewport,editorHeight:Math.round(measurements.editor.height),nextRowNotOverlapping:true};
 }
 async function edit(value,next,revision,width){
  await click(control(value,'纠正'),'correct button');
  await find(textField(value),'visible correction textarea');
  const measured=await geometry(value,width);
  await click(control(value,'取消'),'real cancel pointer click');
  await find('!('+textField(value)+')','edit closed on cancel');
  await click(control(value,'纠正'),'correct button again');
  await click(textField(value),'textarea pointer hit');
  await key('keyDown','a','KeyA',2,65);await key('keyUp','a','KeyA',2,65);
  await cdp('Input.insertText',{text:next});
  assert.equal(await evaluate('('+textField(value)+')?.value'),next);
  await click(control(value,'保存纠正'),'real save pointer click');
  await find(`(${record(next)})?.innerText.includes(${JSON.stringify('第 '+revision+' 版')})`,'persisted correction and revision');
  await click(control(next,'查看版本和依据'),'history pointer click');
  await find(`(${record(next)})?.innerText.includes(${JSON.stringify('v'+revision+' · '+next)})`,'native revision history');
  return{...measured,saveClickable:true,cancelClickable:true,revision};
 }
 await cdp('Emulation.setDeviceMetricsOverride',{width:1180,height:900,deviceScaleFactor:1,mobile:false});
 const wide=await edit('合成编辑第一条','合成实际宽屏纠正',2,1180);
 await cdp('Emulation.setDeviceMetricsOverride',{width:520,height:780,deviceScaleFactor:1,mobile:false});await sleep(250);
 const narrow=await edit('合成实际宽屏纠正','合成实际窄屏纠正',3,520);
 // Exercise both new settings drawers through real pointer clicks. Collapsed
 // disclosures preserve the previously saved correction and the authorization UI.
 for(const id of ['vox-memory-history-drawer','vox-memory-records-drawer']){
  const drawer='document.getElementById('+JSON.stringify(id)+')',summary=drawer+'?.querySelector("summary")';
  await click(summary,'collapse '+id);await find(drawer+'?.open===false','collapsed '+id);
  await click(summary,'expand '+id);await find(drawer+'?.open===true','expanded '+id);
 }
 await cdp('Emulation.setDeviceMetricsOverride',{width:1180,height:900,deviceScaleFactor:1,mobile:false});await sleep(250);
 async function closeSettings(){
  await key('keyDown','Escape','Escape',0,27);await key('keyUp','Escape','Escape',0,27);
  await find('!('+dialog+')','closed native settings dialog');
 }
 async function reopenSettings(){
  await key('keyDown',',','Comma',3,188);await key('keyUp',',','Comma',3,188);await sleep(500);
  if(!await evaluate('Boolean('+dialog+')')){
   await click(buttons('button',`e=>/^(settings|设置|account menu|account and settings|账户菜单|账号菜单)$/i.test(e.getAttribute('aria-label')??'')`),'native settings launcher again');
   if(!await evaluate('Boolean('+dialog+')'))await click(buttons('[role="menuitem"],button',`e=>/^(Settings|设置)/i.test(e.textContent.trim())&&(e.getAttribute('role')==='menuitem'||e.closest('[role="menu"]'))`),'settings menu item again');
  }
  await click(nav,'Vox Memory settings again');
  await find('document.getElementById("vox-memory-history-drawer")','memory settings loaded');
 }
 // Real pointer-driven plugin Setup/Restore. The effective status is read
 // through the actual authenticated owner RPC; the only file read is our
 // synthetic profile's own persisted patch, never daily configuration.
 const setup='document.getElementById("vox-memory-chat-tools")';
 const setupButton=label=>exact('#vox-memory-chat-tools button',label);
 const setupText=text=>setup+'?.innerText.includes('+JSON.stringify(text)+')';
 const toolNames=['vox_memory_search','vox_history_search'];
 const persistedTools=()=>toolNames.filter(name=>new RegExp('\\b'+name+'\\b','u').test(readFileSync(patch,'utf8')));
 const initialPatch=readFileSync(patch,'utf8');
 assert.deepEqual(persistedTools(),[],'synthetic native baseline has no Vox tool patch');
 await find(setupText('未开启'),'actual profile chat tools initially off');
 await find(setup+'?.querySelector("button")?.disabled===false','native configuration action available');
 await click(setupButton('开启原生对话检索支持'),'review exact native tool additions');
 await find(setupText('确认仅新增以下工具到当前 DSH 原生对话模式'),'explicit setup review displayed');
 await click(setupButton('取消'),'cancel setup review');
 await find('!('+setupButton('确认开启检索支持')+')','setup review cancelled');
 assert.equal(readFileSync(patch,'utf8'),initialPatch,'cancelled review must not persist any change');
 await click(setupButton('开启原生对话检索支持'),'review setup again');
 await click(setupButton('确认开启检索支持'),'confirm native chat tool configuration');
 await find(setupText('已配置')+'&&'+setupText('插件管理的新增项：vox_memory_search、vox_history_search'),'owner RPC verified both configured and owned',45000);
 assert.deepEqual(persistedTools(),toolNames,'temporary native patch actually includes both tools');
 await find(setupText('需要重启宿主或新建原生 Agent'),'just-applied reminder');
 await find('!('+setupText('需要重启宿主或新建原生 Agent')+')','success reminder expires, not durable config',8000);
 await click(setupButton('刷新检索配置'),'refresh configured native tools');
 await find(setupText('已配置')+'&&'+setupText('插件管理的新增项：vox_memory_search、vox_history_search'),'actual status survives refresh');
 await closeSettings();await reopenSettings();
 await find(setupText('已配置')+'&&'+setupText('插件管理的新增项：vox_memory_search、vox_history_search'),'actual durable setup status after reopen');
 assert.equal(await evaluate(setupText('需要重启宿主或新建原生 Agent')),false);
 await click(setupButton('恢复原配置'),'review native restore');
 await find(setupText('确认仅移除本插件管理的以下已允许工具'),'explicit restore review');
 await click(setupButton('确认恢复原配置'),'confirm restore owned tool additions');
 await find(setupText('未开启')+'&&'+setupText('插件管理的新增项：无'),'actual owner RPC verifies restored initial config',45000);
 assert.deepEqual(persistedTools(),[],'temporary native patch removed both exactly owned tool names');
 await click(setupButton('刷新检索配置'),'refresh restored configuration');
 await find(setupText('未开启')+'&&'+setupText('插件管理的新增项：无'),'restored status durable on refresh');
 console.log('actual isolated owner ConfigEditor setup, cancel, refresh, reopen and restore verified');
 assert.ok(proof.workspaceId&&proof.sessionId,'native workspace fixture required');
 await closeSettings();
 const nativeRow='document.querySelector('+JSON.stringify('[data-row-key="session:'+proof.sessionId+'"]')+')';
 if(!await evaluate('Boolean('+nativeRow+')')){
  const group=buttons('[role="treeitem"]',`e=>e.textContent.includes('合成界面工作区')&&e.getAttribute('aria-expanded')==='false'`);
  await click(group,'expand native fixture workspace');
 }
 await click(nativeRow,'open existing native workspace session');
 const groupFor=seat=>'document.querySelector('+JSON.stringify('[data-vox-memory-seat="'+seat+'"]')+')';
 const sourceFor=seat=>groupFor(seat)+'?.querySelector(\'[role="switch"][aria-label="紫 · 检索"]\')';
 const receiverFor=seat=>groupFor(seat)+'?.querySelector(\'[role="switch"][aria-label="紫 · 助手"]\')';
 async function switchState(expr,on,description,locked=false){
  await find(`(${expr})?.getAttribute('aria-checked')===${JSON.stringify(String(on))}&&((${expr})?.disabled)===${JSON.stringify(locked)}`,description);
 }
 const hs=sourceFor('header'),hr=receiverFor('header');
 await switchState(hs,false,'ordinary source default off in native header');await switchState(hr,false,'ordinary receiver default off in native header');
 const layouts=[];
 async function layout(seat,width){
  await cdp('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await sleep(250);
  const observed=await evaluate(`(()=>{const group=(${groupFor(seat)}),buttons=Array.from(group?.querySelectorAll('[role="switch"]')??[]);
   const rect=el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
   return{width:innerWidth,seat:${JSON.stringify(seat)},count:buttons.length,selects:group?.querySelectorAll('select').length,nowrap:group?getComputedStyle(group).flexWrap:null,rects:buttons.map(rect)}})()`);
  assert.equal(observed.count,2,'both switches mounted at '+width);assert.equal(observed.selects,0);
  const [a,b]=observed.rects;assert.ok(a.width>0&&b.width>0&&Math.abs(a.y-b.y)<1&&a.right<=b.x,'stable single-line switch pair at '+width+' '+seat);
  assert.ok(Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1,'matching footprints');
  assert.ok(a.x>=0&&b.right<=observed.width+1,'controls fit viewport at '+seat+' '+width+': '+JSON.stringify(observed.rects));
  layouts.push({seat,width:observed.width,buttonWidth:Math.round(a.width),rowHeight:Math.round(a.height)});
 }
 await layout('header',1180);await layout('header',520);await layout('header',1180);
 await click(hr,'assistant from both off');await switchState(hr,true,'assistant on saved');await switchState(hs,true,'assistant forces source on and locks source',true);
 // The virtual panel lives in the public native sidebar panel list, not a
 // patched workspace tree. Native panel More is permitted when unpinned.
 const panelButton=buttons('button',`e=>e.getAttribute('aria-label')==='小紫监听'`);
 if(!await evaluate('Boolean('+panelButton+')')){
  await click(buttons('nav button[aria-haspopup="menu"]',`e=>/^(更多|More)$/i.test(e.getAttribute('aria-label')??'')`),'native sidebar panel More');
  await click(buttons('[role="menuitem"],button',`e=>e.textContent.includes('小紫监听')&&(e.getAttribute('role')==='menuitem'||e.closest('[role="menu"]'))`),'native listening panel menu entry');
 }else await click(panelButton,'native listening panel');
 const list='document.querySelector(".vox-listener-page")';
 await find(list+'?.innerText.includes('+JSON.stringify(proof.sessionId)+')','listener panel contains authorized original session');
 await find(list+'?.innerText.includes("合成监听测试普通会话")','listener panel shows native title');
 await find(list+'?.querySelector("h1")?.textContent==="小紫监听"','fixed native panel name');
 assert.equal(await evaluate(list+'?.querySelectorAll("details,input").length'),0,'no nested drawer or rename input');
 assert.equal(await evaluate('Boolean('+exact('.vox-listener-page button','修改分区名称')+')'),false);
 const listeningRow=`Array.from(document.querySelectorAll('.vox-listener-row')).find(e=>e.innerText.includes(${JSON.stringify(proof.sessionId)}))`;
 await click(listeningRow+'?.querySelector("button")','open original native conversation from virtual panel');
 await switchState(hs,true,'native conversation reopened source',true);await switchState(hr,true,'native conversation reopened receiver');
 await find(nativeRow+'?.getAttribute("aria-selected")==="true"','original workspace membership and native selection unchanged');
 await reopenSettings();
 const grantRow=`Array.from(document.querySelectorAll('#vox-memory-history-drawer .vox-memory-item')).find(e=>e.innerText.includes(${JSON.stringify(proof.sessionId)}))`;
 await find(grantRow,'same source grant displayed in settings');
 const revoke=`Array.from((${grantRow})?.querySelectorAll('button')??[]).find(e=>e.textContent.trim()==='撤销授权')`;
 await find('('+revoke+')?.disabled===true','settings cannot revoke a source while assistant is on');
 await closeSettings();await click(hr,'turn off assistant');await switchState(hr,false,'assistant off saved');
 await switchState(hs,true,'source stays on and can be switched off');
 await reopenSettings();await click(revoke,'revoke now-unlocked source in settings');
 await find('!('+grantRow+')','revoked source leaves settings list');
 await closeSettings();await switchState(hs,false,'settings revoke reflected in header');await switchState(hr,false,'assistant stays off');
 // Native New Session operation retains the selected Workspace; its blank
 // Session hero provides the other supported public extension seat.
 const newSession=buttons('button',`e=>/^(新建会话|新会话|New session|New chat)$/i.test(e.getAttribute('aria-label')??'')`);
 await click(newSession,'native New Session');
 const bs=sourceFor('hero'),br=receiverFor('hero');
 await switchState(bs,false,'blank native session hero source default off');await switchState(br,false,'blank native session hero receiver default off');
 await layout('hero',1180);await layout('hero',520);await layout('hero',1180);
 await click(bs,'hero source on');await switchState(bs,true,'hero source saved');await switchState(br,false,'hero source-only preserves receiver off');
 await click(bs,'hero source off');await switchState(bs,false,'hero source revocation saved');
 console.log(JSON.stringify({passed:true,actualRC5WebSettings:true,realBrowser:'isolated headless Edge',twoRecords:true,wide,narrow,actualOwnerRpcRevisionHistory:true,historyAndRecordsDrawers:true,headerAndHeroControls:true,threeStateCoupling:true,sameSettingsGrant:true,fixedPanelNoNestedDrawer:true,switchLayouts:layouts,transientConfigReminder:true,nativeWorkspaceMembershipPreserved:true,actualChatToolsOwnerSetupRestore:true,setupCancelNoProfileWrite:true,persistedToolNamesVerified:true,setupRefreshReopen:true,noLaunchPatch:true}));
}catch(error){
 primaryFailure=Error(scrub(error.stack??error)+'\nIsolated host log: '+scrub(hostLogs));
 console.error(primaryFailure.message);
}finally{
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
 if(ws?.readyState===WebSocket.OPEN)ws.close();
 await stop(edge);await stop(host);await sleep(700);
 const actual=realpathSync(home),rel=relative(tempParent,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-rc5-memory-proof-')&&statSync(actual).isDirectory());
 try{rmSync(actual,{recursive:true,force:true,maxRetries:8,retryDelay:250})}catch(e){if(!primaryFailure)primaryFailure=e;else console.error('Isolated cleanup failed:',basename(actual))}
}
if(primaryFailure)throw primaryFailure;
