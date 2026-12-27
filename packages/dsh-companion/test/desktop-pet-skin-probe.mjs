// Actual Windows standalone pet skin acceptance using only caller-approved
// pinned local art and isolated Electron. No device access or global mouse.
import assert from 'node:assert/strict';
import {createDesktopPet} from '../desktop-pet/host.mjs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join,resolve,dirname,basename} from 'node:path';
import {realpath,mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const [exe,sha256,artDir,mode='baseline']=process.argv.slice(2);
assert.ok(process.platform==='win32'&&['baseline','candidate','missing'].includes(mode)&&/^[a-f0-9]{64}$/iu.test(sha256??''));
const base=await realpath(tmpdir()),lab=await mkdtemp(join(base,'vox-pet-skin-probe-')),report=join(lab,'result.json'),wrapper=join(lab,'probe.cjs'),appfile=fileURLToPath(new URL('../desktop-pet/main.cjs',import.meta.url));
const source="const {app}=require('electron'),fs=require('node:fs');const snooze=n=>new Promise(r=>setTimeout(r,n));\napp.on('browser-window-created',(_e,w)=>{(async()=>{\n  const diagnostics=[];w.webContents.on('console-message',(_e,d)=>{const s=typeof d==='object'?d.message:String(d);if(/img|image|CSP|policy|block|failed/i.test(s))diagnostics.push(s.replace(/data:[^\\s]+/g,'data:[omitted]').slice(0,200))});\n  for(let i=0;i<160&&!w.isVisible();i++)await snooze(25);\n  const inspect=()=>w.webContents.executeJavaScript(\"(()=>{const p=document.querySelector('#portrait');return {hasArt:document.body.classList.contains('has-art'),imageLoaded:!!p?.naturalWidth,hidden:p?.hidden,hasData:!!p?.src?.startsWith('data:image/webp'),skin:document.body.dataset.skin??null}})()\");\n  await snooze(650);const result={initial:await inspect(),diagnostics};\n  if(mode==='candidate'){\n    fs.writeFileSync(report+'.one','go');for(let i=0;i<80;i++){await snooze(40);const r=await inspect();if(!r.hasArt){result.blob=r;break}}\n    fs.writeFileSync(report+'.two','go');for(let i=0;i<80;i++){await snooze(40);const r=await inspect();if(r.hasArt){result.classic=r;break}}\n  }fs.writeFileSync(report,JSON.stringify(result));w.hide()\n})().catch(e=>{fs.writeFileSync(report,JSON.stringify({error:e.message}));app.quit()});});";
await writeFile(wrapper,'const report='+JSON.stringify(report)+';const mode='+JSON.stringify(mode)+';\n'+source+'\nrequire('+JSON.stringify(appfile)+');');
let child,exit,code,stderr='',observer;const events=[],actions=[],artReports=[];let state={state:'idle',active:false};
const pet=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256},...(mode!=='missing'?{renderAssets:artDir}:{})},
  getSnapshot:()=>state,subscribeSnapshot:fn=>{observer=fn;fn(state);return()=>{observer=null}},invoke:a=>actions.push(a),onVisibility:v=>events.push(v),onArt:v=>artReports.push(v)},{
  privateLink:true,launch:(actual,profile,key)=>{
    const env={APPDATA:profile,LOCALAPPDATA:profile,TMP:profile,TEMP:profile,VOX_PET_LAUNCH_NONCE:key};for(const k of ['WINDIR','SystemRoot','SystemDrive'])if(process.env[k])env[k]=process.env[k];
    child=spawn(actual,[wrapper,'--user-data-dir='+profile],{cwd:lab,env,stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});
    child.stderr.on('data',x=>stderr=(stderr+String(x)).slice(-350));exit=new Promise(r=>child.once('close',c=>{code=c;r()}));return child;
  }});
try{
  const launched=await pet.start();assert.equal(launched.ok,true);
  if(mode==='candidate'){
    for(const [file,skin]of [['one','blob'],['two','classic']]){
      for(let i=0;i<80;i++){try{await readFile(report+'.'+file);break}catch{}await delay(50)}
      state={...state,petSkin:skin};observer?.(state)
    }
  }
  let result;for(let i=0;i<140&&!result;i++){try{result=JSON.parse(await readFile(report,'utf8'))}catch{}if(!result){if(code!==undefined)break;await delay(50)}}
  if(!result||result.error)throw Error(JSON.stringify({result,stderr,code}));
  if(exit)await Promise.race([exit,delay(1800)]);
  console.log(JSON.stringify({mode,result,visibility:events,actions,artReports}));
  assert.deepEqual(actions,[]);assert.deepEqual(events,[true,false]);
  if(mode==='candidate'){assert.deepEqual(artReports,['ready']);assert.equal(result.initial.hasArt,true);assert.equal(result.blob.hasArt,false);assert.equal(result.classic.hasArt,true);assert.equal(result.initial.imageLoaded,true)}
  if(mode==='missing'){assert.deepEqual(artReports,['unavailable']);assert.equal(result.initial.hasArt,false);assert.equal(result.initial.imageLoaded,false)}
}finally{pet.dispose();if(exit)await Promise.race([exit,delay(2000)]);if(child&&code===undefined)child.kill();
  if(dirname(lab)===base&&/^vox-pet-skin-probe-[a-z0-9]{6}$/iu.test(basename(lab))&&await realpath(lab)===lab)
    await rm(lab,{recursive:true,force:false,maxRetries:4,retryDelay:110})}
