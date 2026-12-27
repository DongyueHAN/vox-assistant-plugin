// Explicit Windows acceptance only: caller supplies their verified standalone
// Electron and digest. No installer, updater, DSH, network, microphone, payment,
// user profile or real cursor. The short-lived window uses showInactive().
import {createDesktopPet} from '../desktop-pet/host.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const exe=process.argv[2],sha256=process.argv[3];
if(process.platform!=='win32'||!exe||basename(exe).toLowerCase()!=='electron.exe'||!/^[a-f0-9]{64}$/iu.test(sha256??''))throw Error('Pass standalone Windows electron.exe and its verified SHA-256');
const base=await realpath(tmpdir()),lab=await mkdtemp(join(base,'vox-pet-probe-')),report=join(lab,'report.json'),
  appfile=fileURLToPath(new URL('../desktop-pet/main.cjs',import.meta.url)),wrapper=join(lab,'window-probe.cjs');
const script=[
  "'use strict'; const {app}=require('electron'),fs=require('node:fs');",
  'const report='+JSON.stringify(report)+';',
  "const stage={entered:true};const log=k=>{stage[k]=true;fs.writeFileSync(report+'.stage',JSON.stringify(stage))};log('entry');const originalQuit=app.quit.bind(app);app.quit=()=>{log(new Error('quit').stack.split('\\n').slice(1,6).join(' '));originalQuit()};app.on('before-quit',()=>log('before-quit'));app.on('ready',()=>log('ready'));app.on('browser-window-created',()=>log('window-created'));app.on('quit',()=>log('quit'));process.on('exit',c=>log('exit-'+c));process.on('uncaughtExceptionMonitor',e=>log('exception-'+e.message));",
  "const snooze=n=>new Promise(r=>setTimeout(r,n));",
  "app.on('browser-window-created',(_e,w)=>{w.webContents.on('did-fail-load',(_e,code,desc,url)=>log('load '+code+' '+desc+' '+url));w.webContents.on('render-process-gone',(_e,details)=>log('gone '+JSON.stringify(details)));(async()=>{",
  "for(let i=0;i<120&&!w.isVisible();i++)await snooze(25);",
  "let state='';for(let i=0;i<100;i++){state=await w.webContents.executeJavaScript(\"document.querySelector('#state')?.textContent??''\");if(state==='双方在说')break;await snooze(25)}",
  "const before=w.getBounds(),img=await w.webContents.capturePage(),bitmap=img.toBitmap();let clear=0,solid=0;for(let i=3;i<bitmap.length;i+=4){if(bitmap[i]===0)clear++;if(bitmap[i]>200)solid++;}",
  "const data={version:process.versions.electron,visible:w.isVisible(),nativeHandle:w.getNativeWindowHandle().byteLength,top:w.isAlwaysOnTop(),focused:w.isFocused(),focusable:w.isFocusable(),transparentPixels:clear,solidPixels:solid,state,before};",
  "data.text=await w.webContents.executeJavaScript(\"document.querySelector('#caption').textContent\");",
  "await w.webContents.executeJavaScript(\"document.querySelector('#stop').click();document.querySelector('#pet').dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true}));\");",
  "await snooze(200);data.after=w.getBounds();data.displays=require('electron').screen.getAllDisplays().length;fs.writeFileSync(report,JSON.stringify(data));w.hide();",
  "})().catch(e=>{fs.writeFileSync(report,JSON.stringify({error:String(e?.message).slice(0,300)}));app.quit()});});",
  'require('+JSON.stringify(appfile)+');'
].join('\n');
await writeFile(wrapper,script);
let child,stderr='',stdout='',exit,code;
const events=[],commands=[];
const state={phase:'speaking',mode:'manual',connected:true,userSpeaking:true,assistantSpeaking:true,
  active:true,micActive:true,inputVolume:.65,outputVolume:1,petCaptionEnabled:true,caption:'当前可见的合成测试短句'};
const pet=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256}},
  getSnapshot:()=>state,subscribeSnapshot:fn=>{fn(state);return ()=>{}},
  invoke:a=>commands.push(a),onVisibility:b=>events.push(b)},{
  privateLink:true,launch:(actual,profile,key)=>{
    const env={APPDATA:profile,LOCALAPPDATA:profile,TMP:profile,TEMP:profile,VOX_PET_LAUNCH_NONCE:key};
    for(const k of ['WINDIR','SystemRoot','SystemDrive'])if(process.env[k])env[k]=process.env[k];
    child=spawn(actual,[wrapper,'--user-data-dir='+profile],{cwd:lab,env,stdio:['pipe','pipe','pipe'],shell:false,windowsHide:true});
    child.stdout.on('data',b=>{stdout=(stdout+String(b).replace(/[a-f0-9]{48}/giu,'<nonce>')).slice(-700)});
    child.stderr.on('data',b=>{stderr=(stderr+String(b)).slice(-900)});
    exit=new Promise(r=>child.once('close',c=>{code=c;r()}));
    return child;
  }
});
try{
  const started=await pet.start();
  let result;for(let i=0;i<150&&!result;i++){
    try{result=JSON.parse(await readFile(report,'utf8'))}catch{}
    if(!result){if(code!==undefined)break;await delay(40)}
  }
  if(!started.ok||!result||result.error)throw Error(JSON.stringify({started,result,stderr,stdout,code,stage:await readFile(report+'.stage','utf8').catch(()=>'(no entry)')}));
  assert.equal(result.visible,true);assert.ok(result.nativeHandle>0);assert.equal(result.top,true);
  assert.equal(result.focused,false);assert.equal(result.focusable,false);
  assert.ok(result.solidPixels>0&&result.transparentPixels>0,'transparent and painted pixel regions required');
  assert.equal(result.state,'双方在说');assert.equal(result.text,state.caption);
  assert.ok(result.after.width>result.before.width,'wheel scaling required');
  for(let i=0;i<20&&!events.includes(false);i++)await delay(35);
  assert.deepEqual(events,[true,false]);assert.ok(commands.includes('stop-voice'));assert.equal(pet.isVisible(),false);
  if(exit)await Promise.race([exit,delay(2000)]);
  // Second pass: untouched production spawn/env/cwd/HTML (no wrapper and
  // no JavaScript inside the native view). Heartbeats must keep it visible.
  const plainEvents=[],plain=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256}},
    getSnapshot:()=>({connected:true,phase:'off',mode:'off'}),subscribeSnapshot:()=>()=>{},onVisibility:b=>plainEvents.push(b)});
  let plainStarted;
  try{plainStarted=await plain.start();assert.equal(plainStarted.ok,true);
    await delay(1200);assert.equal(plain.isVisible(),true);plain.stop();
    assert.equal(plain.isVisible(),false);assert.deepEqual(plainEvents,[true,false]);
  }finally{plain.dispose()}
  console.log(JSON.stringify({started,window:result,commands,visibility:events,plainLaunch:plainStarted,plainVisibility:plainEvents},null,2));
}finally{
  pet.dispose();
  if(exit)await Promise.race([exit,delay(2800)]);
  if(child&&code===undefined)child.kill();
  if(dirname(lab)===base&&/^vox-pet-probe-[a-z0-9]{6}$/iu.test(basename(lab))&&await realpath(lab)===lab)
    await rm(lab,{recursive:true,force:false,maxRetries:4,retryDelay:120});
}
