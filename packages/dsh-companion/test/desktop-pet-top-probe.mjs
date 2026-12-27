// Read-only native window style comparison. Only a handle identified as
// belonging to the current isolated Electron test process is queried.
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const [exe,hash,appfileArg]=process.argv.slice(2);
const appfile=appfileArg?resolve(appfileArg):fileURLToPath(new URL('../desktop-pet/main.cjs',import.meta.url));
const {createDesktopPet}=await import(pathToFileURL(join(dirname(appfile),'host.mjs')).href);
const base=await realpath(tmpdir()),lab=await mkdtemp(join(base,'vox-pet-top-probe-')),report=join(lab,'result.json'),wrapper=join(lab,'probe.cjs');
const source="const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');\nconst sleep=n=>new Promise(r=>setTimeout(r,n));\nconst powershell=path.join(process.env.SystemRoot||'C:\\\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');\nconst script=\"$ErrorActionPreference='Stop';Add-Type -TypeDefinition @'\\nusing System; using System.Runtime.InteropServices; public static class VoxPetStyle { [DllImport(\\\"user32.dll\\\")] public static extern int GetWindowLongW(IntPtr hWnd,int nIndex); [DllImport(\\\"user32.dll\\\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd,out uint pid); }\\n'@;$h=[IntPtr]::new([long]$env:VOX_TEST_HWND);[uint32]$owner=0;$thread=[VoxPetStyle]::GetWindowThreadProcessId($h,[ref]$owner);if($thread -eq 0 -or $owner -ne [uint32]$env:VOX_TEST_PID){throw 'not our window'};$s=[VoxPetStyle]::GetWindowLongW($h,-20);[pscustomobject]@{topmost=(($s -band 8) -ne 0);noActivate=(($s -band 0x08000000) -ne 0);ownerVerified=$true}|ConvertTo-Json -Compress\";\nasync function inspect(w){\n const raw=w.getNativeWindowHandle(),value=raw.readBigUInt64LE(0).toString(),env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,VOX_TEST_HWND:value,VOX_TEST_PID:String(process.pid)};\n const native=await new Promise(resolve=>cp.execFile(powershell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,env,timeout:10000},(e,out)=>{if(e)return resolve({verified:false,error:'native-style-query'});try{resolve(JSON.parse(out))}catch{resolve({verified:false,error:'native-style-format'})}}));\n return {electronTop:w.isAlwaysOnTop(),focused:w.isFocused(),visible:w.isVisible(),native}\n}\napp.on('browser-window-created',(_e,w)=>{(async()=>{\n for(let i=0;i<180&&!w.isVisible();i++)await sleep(25);\n const initial=await inspect(w);const r=w.getBounds();w.setBounds({...r,x:r.x-16,y:r.y-12});await sleep(50);\n const moved=await inspect(w);\n fs.writeFileSync(report,JSON.stringify({initial,moved}));w.hide()\n})().catch(e=>{fs.writeFileSync(report,JSON.stringify({error:String(e.message)}));app.quit()});});";
await writeFile(wrapper,'const report='+JSON.stringify(report)+';\n'+source+'\nrequire('+JSON.stringify(appfile)+');');
let child,exit,code,stderr='';const visibility=[];
const pet=createDesktopPet({startup:{desktopPet:{enabled:true,executable:resolve(exe),sha256:hash}},getSnapshot:()=>({state:'idle'}),onVisibility:v=>visibility.push(v)},{
 privateLink:true,launch:(actual,profile,key)=>{
  const env={APPDATA:profile,LOCALAPPDATA:profile,TEMP:profile,TMP:profile,VOX_PET_LAUNCH_NONCE:key};
  for(const k of ['WINDIR','SystemRoot','SystemDrive'])if(process.env[k])env[k]=process.env[k];
  child=spawn(actual,[wrapper,'--user-data-dir='+profile],{cwd:lab,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stderr.on('data',b=>stderr=(stderr+String(b)).slice(-300));exit=new Promise(r=>child.once('close',c=>{code=c;r()}));return child
 }});
try{
 const start=await pet.start();assert.equal(start.ok,true);
 let found;for(let i=0;i<200&&!found;i++){try{found=JSON.parse(await readFile(report,'utf8'))}catch{}if(code!==undefined)break;if(!found)await delay(50)}
 if(!found||found.error)throw Error(JSON.stringify({found,code,stderr}));
 await Promise.race([exit,delay(1500)]);console.log(JSON.stringify({windowStyle:found,visibility}));
 assert.equal(found.initial.focused,false);assert.equal(found.moved.focused,false)
}finally{pet.dispose();if(exit)await Promise.race([exit,delay(1500)]);if(child&&code===undefined)child.kill();
 if(dirname(lab)===base&&/^vox-pet-top-probe-[a-z0-9]{6}$/iu.test(basename(lab))&&await realpath(lab)===lab)await rm(lab,{recursive:true,force:false,maxRetries:4,retryDelay:80})}
