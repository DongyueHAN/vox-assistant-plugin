// Isolated actual Windows Electron BrowserWindow regression. No global mouse
// events. Synthetic logical desktop cursor; actual HWND/renderer/IPC/geometry.
import assert from 'node:assert/strict';
import {createDesktopPet} from '../desktop-pet/host.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const [exe,sha256,kind='candidate',dpi='1.25']=process.argv.slice(2);
assert.ok(process.platform==='win32'&&exe&&basename(exe).toLowerCase()==='electron.exe'&&/^[a-f0-9]{64}$/iu.test(sha256??''));
assert.ok(['baseline','candidate'].includes(kind));assert.ok(['1','1.25','1.5','1.75','2'].includes(dpi));
const base=await realpath(tmpdir()),lab=await mkdtemp(join(base,'vox-pet-drag-probe-')),report=join(lab,'report.json'),
  appfile=fileURLToPath(new URL('../desktop-pet/main.cjs',import.meta.url)),wrapper=join(lab,'probe.cjs');
const codeString=String.raw`
const {app,screen,ipcMain}=require('electron'),fs=require('node:fs');
const snooze=n=>new Promise(r=>setTimeout(r,n));
let cursor=null;
app.on('browser-window-created',(_e,w)=>{(async()=>{
  const realCursor=screen.getCursorScreenPoint.bind(screen);
  screen.getCursorScreenPoint=()=>cursor?{...cursor}:realCursor();
  for(let i=0;i<180&&!w.isVisible();i++)await snooze(25);
  const originalPos=w.setPosition.bind(w),originalBounds=w.setBounds.bind(w),calls=[],samples=[];
  let phase='setup';
  w.setPosition=(x,y,...other)=>{calls.push({phase,kind:'position',x,y});return originalPos(x,y,...other)};
  w.setBounds=(bounds,...other)=>{calls.push({phase,kind:'bounds',...bounds});return originalBounds(bounds,...other)};
  const before=w.getBounds();
  const dimensions=await w.webContents.executeJavaScript("(()=>{const r=document.querySelector('#pet').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  const send=(k,v)=>ipcMain.emit('vox-pet-ui',{sender:w.webContents,senderFrame:w.webContents.mainFrame},k,v);
  const point={x:before.x+60,y:before.y+55};cursor={...point};
  phase='hold';const token=1;send('down',token);
  for(let i=0;i<45;i++){send('move',token);send('drag-alive',token);await snooze(16);if(i%8===0)samples.push(w.getBounds())}
  const held=w.getBounds();phase='release-hold';send('up',token);await snooze(80);const holdEnd=w.getBounds();
  phase='drag';const second=2;cursor={...point};send('down',second);await snooze(220);
  cursor={x:point.x-125,y:point.y-83};send('move',second);send('drag-alive',second);await snooze(90);const moved=w.getBounds();
  phase='repeat';for(let i=0;i<50;i++){send('move',second);send('drag-alive',second);await snooze(16)}
  const repeated=w.getBounds();
  phase='release-drag';send('up',second);await snooze(100);const releaseEnd=w.getBounds();
  phase='after-release';cursor={x:point.x+200,y:point.y+200};for(let i=0;i<5;i++){send('move',second);send('drag-alive',second);await snooze(30)}
  const after=w.getBounds();
  phase='renderer';cursor={x:after.x+50,y:after.y+60};
  const dbg=w.webContents.debugger;let renderer={ok:false};const observe=(_e,k,v)=>{if(['down','move','up','drag-alive','cancel'].includes(k))renderer.events.push(k)};
  renderer.events=[];ipcMain.on('vox-pet-ui',observe);
  try{
    dbg.attach('1.3');
    const p={x:Math.round(dimensions.x),y:Math.round(dimensions.y)};
    await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...p,button:'none',buttons:0});
    await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1});
    await snooze(220);
    await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...p,button:'left',buttons:1});await snooze(100);
    await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',buttons:0,clickCount:1});await snooze(100);
    renderer.ok=renderer.events.includes('down')&&renderer.events.includes('up');
  }catch(e){renderer.error=String(e.message)}finally{if(dbg.isAttached())dbg.detach();ipcMain.off('vox-pet-ui',observe)}
  const data={electron:process.versions.electron,scaleFactor:screen.getPrimaryDisplay().scaleFactor,zoom:w.webContents.getZoomFactor(),displays:screen.getAllDisplays().length,focused:w.isFocused(),before,held,holdEnd,moved,repeated,releaseEnd,after,samples,callsPerPhase:Object.fromEntries([...new Set(calls.map(c=>c.phase))].map(p=>[p,calls.filter(c=>c.phase===p).length])),renderer};
  fs.writeFileSync(report,JSON.stringify(data));w.hide();
})().catch(e=>{fs.writeFileSync(report,JSON.stringify({error:String(e.message)}));app.quit()});});
`;
await writeFile(wrapper,'const report='+JSON.stringify(report)+';\n'+codeString+'\nrequire('+JSON.stringify(appfile)+');');
let child,exit,exitCode,stderr='';const commands=[],events=[];
const pet=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256}},
  getSnapshot:()=>({phase:'off',mode:'off',connected:true}),subscribeSnapshot:()=>()=>{},
  invoke:a=>commands.push(a),onVisibility:v=>events.push(v)},{privateLink:true,launch:(actual,profile,key)=>{
    const env={APPDATA:profile,LOCALAPPDATA:profile,TEMP:profile,TMP:profile,VOX_PET_LAUNCH_NONCE:key};
    for(const k of ['WINDIR','SystemRoot','SystemDrive'])if(process.env[k])env[k]=process.env[k];
    child=spawn(actual,[wrapper,'--user-data-dir='+profile,'--force-device-scale-factor='+dpi],{cwd:lab,env,stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});
    child.stderr.on('data',d=>stderr=(stderr+String(d)).slice(-500));
    exit=new Promise(r=>child.once('close',c=>{exitCode=c;r()}));return child;
  }});
try{
  const started=await pet.start();
  let result;for(let i=0;i<200&&!result;i++){try{result=JSON.parse(await readFile(report,'utf8'))}catch{}if(!result){if(exitCode!==undefined)break;await delay(40)}}
  if(!started.ok||!result||result.error)throw Error(JSON.stringify({started,result,stderr,exitCode}));
  if(exit)await Promise.race([exit,delay(2000)]);
  console.log(JSON.stringify({kind,dpi,result,commands,events},null,2));
  if(kind==='candidate'){
    const {before,held,holdEnd,moved,repeated,releaseEnd,after,callsPerPhase,focused,renderer}=result;
    assert.deepEqual(held,before);assert.deepEqual(holdEnd,before);assert.equal(callsPerPhase.hold??0,0);assert.equal(callsPerPhase['release-hold']??0,0);
    assert.ok(Math.abs((moved.x-before.x)+125)<=2&&Math.abs((moved.y-before.y)+83)<=2);
    assert.deepEqual(repeated,moved);assert.equal(callsPerPhase.repeat??0,0);assert.deepEqual(after,releaseEnd);
    assert.equal(focused,false);assert.deepEqual(commands,[]);assert.deepEqual(events,[true,false]);assert.ok(renderer.ok);
  }
}finally{
  pet.dispose();if(exit)await Promise.race([exit,delay(1800)]);if(child&&exitCode===undefined)child.kill();
  if(dirname(lab)===base&&/^vox-pet-drag-probe-[a-z0-9]{6}$/iu.test(basename(lab))&&await realpath(lab)===lab)
    await rm(lab,{recursive:true,force:false,maxRetries:5,retryDelay:90});
}
