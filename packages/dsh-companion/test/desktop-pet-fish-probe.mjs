// Actual isolated Windows Electron with locally reviewed optional assets.
// No user mouse, microphone, credentials, model, network or daily DSH.
import assert from 'node:assert/strict';
import {createDesktopPet} from '../desktop-pet/host.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm,realpath,mkdir,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const [exe,sha256,classicDir,fishDir,mode='valid',dpi='1.25']=process.argv.slice(2);
assert.ok(process.platform==='win32'&&['valid','missing','invalid'].includes(mode)&&/^[a-f0-9]{64}$/iu.test(sha256??''));
const base=await realpath(tmpdir()),lab=await mkdtemp(join(base,'vox-fish-probe-')),report=join(lab,'report.json'),wrapper=join(lab,'window.cjs');
const appfile=fileURLToPath(new URL('../desktop-pet/main.cjs',import.meta.url));
const source="'use strict';\nconst {app,ipcMain,screen}=require('electron'),fs=require('node:fs');\nconst sleep=ms=>new Promise(r=>setTimeout(r,ms));\nconst test=async(w)=>{\n const topTrace=[];const realTop=w.setAlwaysOnTop.bind(w);w.setAlwaysOnTop=(...args)=>{realTop(...args);topTrace.push({set:args[0],actual:w.isAlwaysOnTop()})};w.on('always-on-top-changed',(_e,v)=>topTrace.push({event:v}));\n const call=code=>w.webContents.executeJavaScript(code);\n const inspect=()=>call(\"(()=>{const b=document.body,c=document.querySelector('#fish-canvas'),p=document.querySelector('#portrait');return {skin:b.dataset.skin??null,pose:c.dataset.pose??null,frame:c.dataset.frame??null,mouth:Number(c.dataset.mouth||0),canvasVisible:!c.hidden,portraitVisible:!p.hidden,caption:document.querySelector('#caption').textContent,stopVisible:!document.querySelector('#stop').hidden}})()\");\n const until=async(pred,ms=7000)=>{const end=Date.now()+ms;while(Date.now()<end){const s=await inspect();if(pred(s))return s;await sleep(25)}throw Error('state timeout '+JSON.stringify(await inspect()))};\n for(let i=0;i<140&&!w.isVisible();i++)await sleep(25);\n const waitState=async(n,pred)=>{fs.writeFileSync(report+'.request',String(n));const s=await until(pred);fs.writeFileSync(report+'.ack-'+n,JSON.stringify(s));return s};\n if(mode!=='valid'){\n   await sleep(500);const initial=await inspect();fs.writeFileSync(report,JSON.stringify({initial}));w.hide();return\n }\n const beforeHandle=w.getNativeWindowHandle().toString('hex');\n const result={initial:await until(s=>s.skin==='classic'&&s.portraitVisible),steps:[],topInitial:w.isAlwaysOnTop()};\n const wave=await waitState(1,s=>s.skin==='fish'&&s.pose==='wave'&&s.canvasVisible);\n await sleep(140);const waveLater=await inspect();\n if(wave.frame===waveLater.frame)throw Error('actual wave did not animate');\n result.wave={first:wave.frame,later:waveLater.frame};\n const transparent=await call(\"(()=>{const c=document.querySelector('#fish-canvas'),q=c.getContext('2d').getImageData(0,0,512,512).data;let zero=0,opaque=0;for(let i=3;i<q.length;i+=4){if(q[i]===0)zero++;if(q[i]>200)opaque++}return {zero,opaque}})()\");\n result.transparent=transparent;\n if(!(transparent.zero>10000&&transparent.opaque>10000))throw Error('transparent and visible tile expected');\n // Check actual renderer alpha-based hit requests using trusted synthetic\n // mouse events restricted to this webContents, not global Windows input.\n const hits=[],rawHit=w.setIgnoreMouseEvents.bind(w);w.setIgnoreMouseEvents=(value,options)=>{hits.push(value);return rawHit(value,options)};\n const points=await call(\"(()=>{const c=document.querySelector('#fish-canvas'),r=c.getBoundingClientRect(),d=c.getContext('2d').getImageData(0,0,512,512).data;let edge,solid;for(let y=20;y<492;y+=4)for(let x=20;x<492;x+=4){const a=d[(y*512+x)*4+3];const p={x:Math.round(r.x+x*r.width/512),y:Math.round(r.y+y*r.height/512)};if(a===0&&!edge)edge=p;if(a>230&&!solid&&x>145&&x<358&&y>145&&y<358)solid=p}return {edge,solid}})()\");\n const debug=w.webContents.debugger;\n if(points.edge&&points.solid){\n   try{debug.attach('1.3');await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...points.edge,button:'none',buttons:0});await sleep(80);await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...points.solid,button:'none',buttons:0});await sleep(80)}\n   catch(e){result.hitError=String(e.message)}\n   finally{if(debug.isAttached())debug.detach()}\n }\n result.hitRequests=hits;w.setIgnoreMouseEvents=rawHit;\n\n result.steps.push(await waitState(2,s=>s.pose==='listening'&&s.frame==='0:1'));\n result.steps.push(await waitState(3,s=>s.pose==='thinking'&&s.frame==='2:3'));\n result.steps.push(await waitState(4,s=>s.pose==='speaking'&&s.mouth>0&&s.caption==='合成短字幕'));\n // Mid-nod frame 4 must be observable during recovery.\n result.steps.push(await waitState(5,s=>s.pose==='speaking'&&s.frame==='2:4'));\n result.steps.push(await waitState(6,s=>s.pose==='paused'&&s.frame==='0:3'&&s.mouth===0));\n result.steps.push(await waitState(7,s=>s.pose==='error'&&s.frame==='3:2'));\n result.steps.push(await waitState(8,s=>s.pose==='review'&&s.frame==='0:3'));\n result.steps.push(await waitState(9,s=>s.skin==='blob'&&!s.canvasVisible&&!s.portraitVisible));\n result.steps.push(await waitState(10,s=>s.skin==='classic'&&!s.canvasVisible&&s.portraitVisible));\n result.steps.push(await waitState(11,s=>s.skin==='fish'&&s.canvasVisible&&s.pose==='speaking'));\n // Existing main-process drag contract against actual high-DPI HWND with\n // a synthetic absolute DIP cursor. No global mouse movement.\n let cursor,raw=screen.getCursorScreenPoint.bind(screen);screen.getCursorScreenPoint=()=>cursor?{...cursor}:raw();\n const start=w.getBounds();cursor={x:start.x+55,y:start.y+60};const anchor={...cursor};\n const cmd=(k,v)=>ipcMain.emit('vox-pet-ui',{sender:w.webContents,senderFrame:w.webContents.mainFrame},k,v);\n cmd('down',1);for(let i=0;i<25;i++){cmd('drag-alive',1);await sleep(16)}\n const held=w.getBounds();cursor={x:anchor.x-90,y:anchor.y-45};await sleep(95);const moved=w.getBounds();\n for(let i=0;i<32;i++){cmd('drag-alive',1);await sleep(16)}\n const repeated=w.getBounds();cmd('up',1);await sleep(70);const released=w.getBounds();\n screen.getCursorScreenPoint=raw;result.drag={start,held,moved,repeated,released,dpi:screen.getPrimaryDisplay().scaleFactor};\n result.sameWindow=beforeHandle===w.getNativeWindowHandle().toString('hex');result.topTrace=topTrace;result.topBeforeStop=w.isAlwaysOnTop();result.focused=w.isFocused();\n await call(\"document.querySelector('#stop').click()\");await sleep(150);\n const shot=(await w.webContents.capturePage()).toBitmap();let clear=0,solid=0;for(let i=3;i<shot.length;i+=4){if(shot[i]===0)clear++;if(shot[i]>200)solid++}\n result.window={clear,solid,visible:w.isVisible(),top:w.isAlwaysOnTop()};\n fs.writeFileSync(report,JSON.stringify(result));w.hide()\n};\napp.on('browser-window-created',(_e,w)=>{test(w).catch(e=>{fs.writeFileSync(report,JSON.stringify({error:String(e.message).slice(0,400)}));app.quit()})});";
await writeFile(wrapper,'const report='+JSON.stringify(report)+';const mode='+JSON.stringify(mode)+';\n'+source+'\nrequire('+JSON.stringify(appfile)+');');
let chosenDir=fishDir;
if(mode==='invalid'){chosenDir=join(lab,'invalid-art');await mkdir(chosenDir);await writeFile(join(chosenDir,'expressions.webp'),Buffer.alloc(1051082))}
let child,profile,exit,exitCode,sub,stderr='';
const vis=[],actions=[],reports=[],artReports=[];
let view={state:'idle',active:false,petSkin:mode==='valid'?'classic':'fish'};
const pet=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256},renderAssets:classicDir,...(mode!=='missing'?{fishAssets:chosenDir}:{})},
 getSnapshot:()=>view,subscribeSnapshot:fn=>{sub=fn;fn(view);return()=>{sub=null}},invoke:a=>actions.push(a),onVisibility:v=>vis.push(v),onArt:s=>artReports.push(s),onFishArt:s=>reports.push(s)},{
 privateLink:true,launch:(actual,folder,key)=>{
  profile=folder;const env={APPDATA:profile,LOCALAPPDATA:profile,TMP:profile,TEMP:profile,VOX_PET_LAUNCH_NONCE:key};
  for(const k of ['WINDIR','SystemRoot','SystemDrive'])if(process.env[k])env[k]=process.env[k];
  child=spawn(actual,[wrapper,'--user-data-dir='+profile,'--force-device-scale-factor='+dpi],{cwd:lab,env,stdio:['ignore','pipe','pipe'],shell:false,windowsHide:true});
  child.stderr.on('data',b=>stderr=(stderr+String(b)).slice(-600));exit=new Promise(r=>child.once('close',c=>{exitCode=c;r()}));return child
 }});
const steps=[
 {state:'idle',active:false,petSkin:'fish'},
 {state:'listening',active:true,micActive:true,petSkin:'fish',userSpeaking:true,inputLevel:.4},
 {state:'thinking',active:true,micActive:true,petSkin:'fish',thinking:true},
 {state:'speaking',active:true,micActive:true,petSkin:'fish',assistantSpeaking:true,outputLevel:.6,petCaptionEnabled:true,caption:'合成短字幕'},
 {state:'recovering',active:true,micActive:true,petSkin:'fish',assistantSpeaking:true,outputLevel:.5},
 {state:'paused',active:true,micActive:true,petSkin:'fish',paused:true},
 {state:'error',active:false,petSkin:'fish'},
 {state:'review',active:true,micActive:true,petSkin:'fish'},
 {state:'idle',active:false,petSkin:'blob'},
 {state:'idle',active:false,petSkin:'classic'},
 {state:'speaking',active:true,micActive:true,assistantSpeaking:true,outputLevel:.6,petSkin:'fish'}
];
async function until(fn,ms=12000){
 const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v}catch{}if(exitCode!==undefined)break;await delay(30)}
 throw Error('timeout '+JSON.stringify({exitCode,stderr,report:await readFile(report,'utf8').catch(()=>null)}));
}
try{
 const start=await pet.start();assert.equal(start.ok,true);
 if(mode==='valid'){
  await until(()=>reports.includes('ready'));
  for(let i=0;i<steps.length;i++){
    await until(async()=>Number(await readFile(report+'.request','utf8'))===i+1);
    view=steps[i];sub?.(view);await until(()=>readFile(report+'.ack-'+(i+1),'utf8'))
  }
 }
 const result=await until(async()=>JSON.parse(await readFile(report,'utf8')));
 if(result.error)throw Error(result.error);
 if(exit)await Promise.race([exit,delay(2000)]);
 for(let i=0;i<60;i++){try{await access(profile)}catch{break}await delay(60)}
 let profileRemoved=false;try{await access(profile)}catch{profileRemoved=true}
 assert.deepEqual(vis,[true,false]);assert.equal(profileRemoved,true);
 if(mode==='valid'){
  assert.deepEqual(reports,['ready']);assert.deepEqual(artReports,['ready']);assert.equal(result.sameWindow,true);assert.equal(result.focused,false);assert.deepEqual(actions,['stop-voice']);
  assert.deepEqual(result.drag.start,result.drag.held);assert.ok(Math.abs(result.drag.moved.x-result.drag.start.x+90)<=2&&Math.abs(result.drag.moved.y-result.drag.start.y+45)<=2);
  assert.deepEqual(result.drag.moved,result.drag.repeated);assert.deepEqual(result.drag.repeated,result.drag.released);assert.ok(result.window.clear>0&&result.window.solid>0);assert.ok(result.hitRequests.includes(true)&&result.hitRequests.includes(false));// Actual native topmost is separately compared against the frozen baseline. Both use the unchanged topmost request.
 }else{assert.deepEqual(reports,[mode==='missing'?'unavailable':'invalid']);assert.equal(result.initial.skin,'blob');assert.equal(result.initial.canvasVisible,false);assert.deepEqual(actions,[])}
 console.log(JSON.stringify({mode,result,visibility:vis,actions,fishReports:reports,classicReports:artReports,profileRemoved},null,2));
}finally{pet.dispose();if(exit)await Promise.race([exit,delay(1800)]);if(child&&exitCode===undefined)child.kill();
 if(dirname(lab)===base&&/^vox-fish-probe-[a-z0-9]{6}$/iu.test(basename(lab))&&await realpath(lab)===lab)await rm(lab,{recursive:true,force:false,maxRetries:4,retryDelay:100})}
