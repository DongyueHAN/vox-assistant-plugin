// SPDX-License-Identifier: GPL-3.0-only
// Strictly pinned local portable runtime. Never install Python globally or run
// wheel setup scripts. Host's worker uses this as an isolated CPython environment.
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {join, resolve, relative, dirname, isAbsolute, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {acquire,extractZip,directPath,lockFile,verifyBlob} from './setup-core.mjs';
import fishLoader from '../../packages/dsh-companion/desktop-pet/fish-assets.cjs';
import {readOriginalMedia} from '../../packages/dsh-companion/src/local-startup.js';
const lockURL=new URL('./setup-natural-pins.json',import.meta.url);
export const pins=JSON.parse((await fs.readFile(lockURL,'utf8')).replace(/^\uFEFF/u,''));
const mark='.vox-runtime.json';
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const worker=join(source,'packages/dsh-companion/voice/duplex/worker.py');
const {source:fishSource,pins:productFishPins,readFishAssets}=fishLoader;
if(!/^[0-9a-f]{40}$/u.test(fishSource.commit)||fishSource.repository!==`https://github.com/DongyueHAN/VoxDesk/tree/${fishSource.commit}/assets/whale`)fail('Invalid product fish source pin.');
export const fishPins=Object.freeze(productFishPins.map(p=>Object.freeze({id:p.name,bytes:p.size,sha256:p.sha256,
 url:`https://raw.githubusercontent.com/DongyueHAN/VoxDesk/${fishSource.commit}/assets/whale/${p.name}`,
 license:'YunYueSama project attribution license 1.0 (custom); underlying third-party rights separate; explicit reviewed local use only'})));
const targetNames={python:'python-3.13.17',natural:'duplex-3.13.17',desktop:'electron-45.8.2',art:'shared-art-cd8f353',fish:'fish-art-'+fishSource.commit.slice(0,7)};
const group={python:[pins.python],natural:[pins.python,...pins.wheels,...pins.models],desktop:[pins.electron],art:pins.art,fish:fishPins};
const wheelVersions=pins.wheels.map(p=>{const [name,version]=p.id.split('-');return [name.replaceAll('_','-'),version]});
function fail(msg){throw Error(msg)}
async function stat(path){try{return await fs.lstat(path)}catch(e){if(e.code==='ENOENT')return null;throw e}}
const same=(a,b)=>resolve(a).toLowerCase()===resolve(b).toLowerCase();
async function pathReal(dir){const s=await fs.lstat(dir);if(s.isSymbolicLink()||!same(await fs.realpath(dir),dir))fail('Redirected runtime path: '+dir);return s}
async function rootPath(root,create=false){
 if(typeof root!=='string'||!isAbsolute(root)||!/^[A-Za-z]:[\\/]/u.test(root)||/[\x00-\x1f]/u.test(root))fail('Runtime root must be an absolute local Windows directory.');
 root=directPath(resolve(root));
 if(same(root,dirname(root)))fail('Drive root forbidden.');
 const s=await stat(root);if(!s){if(!create)fail('Resource root not present.');await fs.mkdir(root,{recursive:true});}
 if(!(await pathReal(root)).isDirectory())fail('Invalid runtime root.');
 return root;
}
async function digest(path){const h=createHash('sha256');for await(const d of createReadStream(path))h.update(d);return h.digest('hex')}
function lockedSources(kind){return group[kind].map(({id,sha256,bytes})=>({id,sha256,bytes}))}
async function tree(dir){
 const entries={};let count=0,bytes=0;
 async function walk(base,pre=''){
  if(!(await pathReal(base)).isDirectory())fail('Invalid directory');
  for(const e of await fs.readdir(base,{withFileTypes:true})){
   const key=pre+e.name;if(key===mark)continue;
   if(e.isSymbolicLink())fail('Runtime symlink not allowed: '+key);
   const p=join(base,e.name);const st=await pathReal(p);
   if(e.isDirectory()&&st.isDirectory())await walk(p,key+'/');
   else if(e.isFile()&&st.isFile()&&st.nlink===1){count++;bytes+=st.size;if(count>30000||bytes>900_000_000)fail('Runtime tree exceeds resource bounds.');entries[key]={bytes:st.size,sha256:await digest(p)};}
   else fail('Unsupported runtime entry: '+key);
  }
 }
 await walk(dir);
 return Object.fromEntries(Object.entries(entries).sort(([a],[b])=>a.localeCompare(b,'en')));
}
async function readMarker(dir,kind){
 if(!(await pathReal(dir)).isDirectory())fail('Invalid runtime root.');
 const filename=join(dir,mark);
 if(!(await pathReal(filename)).isFile()||(await fs.stat(filename)).nlink!==1||(await fs.stat(filename)).size>8_000_000)fail('Unknown runtime owner manifest.');
 const m=JSON.parse(await fs.readFile(filename,'utf8'));
 if(m.type!=='vox-runtime'||m.schema!==1||m.kind!==kind||JSON.stringify(m.sources)!==JSON.stringify(lockedSources(kind))||!m.files||typeof m.files!=='object')fail('Unknown runtime ownership or pinned version: '+dir);
 return m;
}
async function verifyTree(dir,kind){
 const m=await readMarker(dir,kind);const actual=await tree(dir);
 if(JSON.stringify(actual)!==JSON.stringify(m.files))fail('Runtime content differs from verified installation: '+dir);
 return m;
}
function childRun(exe,args,{cwd,timeout=45000,env={}}={}){
 // Preserve necessary Windows system lookup but remove Python dynamic injection,
 // inherited Electron mode flags and unrelated account variables.
 const keep={};
 for(const key of Object.keys(process.env)){if(/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|COMSPEC|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|PROCESSOR_IDENTIFIER|PATHEXT|PATH)$/iu.test(key))keep[key]=process.env[key]}
 const r=spawnSync(exe,args,{cwd,env:{...keep,...env},windowsHide:true,encoding:'utf8',timeout,maxBuffer:2_000_000,stdio:['ignore','pipe','pipe']});
 if(r.status!==0||r.error)fail('Runtime smoke failed: '+(r.error?.message??r.stderr?.slice(-1200)??r.status));
 return r.stdout||'';
}
function pythonExe(dir){return join(dir,'Scripts','python.exe')}
function smokePython(dir){
 const msg=childRun(pythonExe(dir),['-I','-B','-c','import sys,struct,bz2,tarfile,zipfile; assert (sys.version_info.major,sys.version_info.minor,sys.version_info.micro)==(3,13,17); assert struct.calcsize("P")==8; print("python-ok")'],{cwd:dir,timeout:15000});
 if(!msg.includes('python-ok'))fail('Python stdlib check failed.');
}
function smokeNatural(dir){
 smokePython(dir);
 const check='import importlib.metadata as m,json,sys; assert all(m.version(n)==v for n,v in json.loads(sys.argv[1])); import numpy,onnxruntime,sherpa_onnx; print("wheels-ok")';
 const out=childRun(pythonExe(dir),['-I','-B','-c',check,JSON.stringify(wheelVersions)],{cwd:dir});
 if(!out.includes('wheels-ok'))fail('Wheel version check failed.');
 const ready=childRun(pythonExe(dir),['-I','-B','-u','-X','utf8',worker,join(dir,'models')],{cwd:dir,timeout:60000});
 if(!ready.split(/\r?\n/u).some(s=>{try{return JSON.parse(s).t==='ready'}catch{return false}}))fail('Production natural worker missing ready event.');
}
async function smokeDesktop(dir){
 const exe=join(dir,'electron.exe');
 if(await digest(exe)!==pins.electronExeSha256)fail('Electron executable SHA-256 mismatch.');
 const out=childRun(exe,['-e','console.log(process.versions.electron)'],{cwd:dir,env:{ELECTRON_RUN_AS_NODE:'1'},timeout:30000}).trim();
 if(out!=='45.8.2')fail('Electron version mismatch: '+out);
 return {desktopPet:{enabled:true,executable:exe,sha256:pins.electronExeSha256}};
}
async function getRoot(kind,opts){const root=await rootPath(opts.root,!!opts.create);return join(root,targetNames[kind]);}
// Windows Defender/executable handles can outlive a synchronous child exit.
// Retry only known transient sharing failures and only while the exact source
// remains a direct directory and target is absent. Never remove a target to
// make a rename succeed.
export async function moveRuntime(from,to,{rename=fs.rename,wait=delay,waits=[150,300,600,1000,1500,2000,2500,3000]}={}){
 for(let n=0;;n++){
  if(!(await pathReal(from)).isDirectory())fail('Invalid runtime promotion source.');
  directPath(dirname(to));
  if(await stat(to))fail('Runtime promotion target already exists.');
  try{await rename(from,to);return}catch(e){
   if(process.platform!=='win32'||!['EPERM','EBUSY','EACCES'].includes(e.code)||n===waits.length)throw e;
   await wait(waits[n]);
  }
 }
}
async function recoverStage(dest,kind,smoke){
 const prefix='.'+targetNames[kind]+'.stage-';
 const valid=[];
 for(const e of await fs.readdir(dirname(dest),{withFileTypes:true})){
  if(!e.isDirectory()||!e.name.startsWith(prefix)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(e.name.slice(prefix.length)))continue;
  const p=join(dirname(dest),e.name);
  try{await verifyTree(p,kind);valid.push(p)}catch{/* Leave incomplete/unowned stages exactly as they are. */}
 }
 if(valid.length>1)fail('Multiple verified runtime stages remain; select or relocate them manually before retry.');
 if(!valid.length)return false;
 const p=valid[0];
 await smoke(p);
 await verifyTree(p,kind);
 await moveRuntime(p,dest);
 console.error('[recovered verified runtime stage] '+targetNames[kind]);
 return true;
}
async function fresh(kind,opts,build,smoke){
 const dest=await getRoot(kind,{...opts,create:true});
 const release=lockFile(dest+'.lock');
 try{
 const existing=await stat(dest);
 if(existing){
  // Never replace an unmarked or redirected directory. If an owned exact-pinned
  // assembly is damaged, retain it by quarantining only after its replacement
  // has passed complete verification. No user-created data is deleted.
  await readMarker(dest,kind);
  try{await verifyTree(dest,kind);await smoke(dest);return dest}catch(e){
   if(!opts.repair)throw e;
  }
 }
 if(!existing&&await recoverStage(dest,kind,smoke))return dest;
 const stage=join(dirname(dest),'.'+targetNames[kind]+'.stage-'+randomUUID());
 await fs.mkdir(stage);
 try{
  await build(stage);
  await smoke(stage);
  const files=await tree(stage);
  await fs.writeFile(join(stage,mark),JSON.stringify({type:'vox-runtime',schema:1,kind,sources:lockedSources(kind),files})+'\n',{flag:'wx'});
  // If another process created destination concurrently, never overwrite.
  let preserved;
  if(existing){
   await readMarker(dest,kind);
   preserved=dest+'.preserved-'+randomUUID();
   await moveRuntime(dest,preserved);
  }else if(await stat(dest))fail('Runtime destination appeared during provisioning.');
  try{await moveRuntime(stage,dest)}catch(e){
   if(preserved&&!(await stat(dest)))await moveRuntime(preserved,dest);
   throw e;
  }
  return dest;
 }catch(e){throw Error('Provision failed; no installed runtime overwritten. Staged resources retained at '+stage+': '+e.message)}
 }finally{release()}
}
async function buildPython(stage,opts){
 const blob=await acquire(pins.python,opts);
 await extractZip(blob,join(stage,'Scripts'),{maxBytes:24_000_000,maxFiles:100});
 // An explicit local path list only. Omit import site, to avoid running .pth
 // commands and environment/user startup scripts; importlib.metadata works on
 // an explicitly listed directory. No global site-packages, pip or installer.
 await fs.mkdir(join(stage,'Scripts','site-packages'));
 await fs.writeFile(join(stage,'Scripts','python313._pth'),'python313.zip\n.\nsite-packages\n');
}
async function mergeWheel(staging,dst){
 // Wheel .data/data/Scripts (sherpa-onnx-core) is kept under the isolated
 // site-packages scheme, just as the tested portable assembly.
 // No .data/scripts, arbitrary target relocation, executables, or post-install
 // hooks are invoked.
 async function copy(dir,relativePath=''){
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
   const p=join(dir,e.name),n=relativePath?relativePath+'/'+e.name:e.name;
   if(e.isSymbolicLink())fail('Wheel symlink forbidden.');
   if(e.isDirectory()){await copy(p,n);continue;}
   if(!e.isFile())fail('Invalid wheel member.');
   let dest=n;
   if(n.split('/')[0].endsWith('.data')){
    const [root,scheme,...rest]=n.split('/');
    if(scheme!=='data'||!rest.length)fail('Unsupported wheel data scheme.');
    dest=rest.join('/');
   }
   if(dest.toLowerCase().endsWith('.pth'))fail('Executable .pth wheel member forbidden.');
   const out=join(dst,...dest.split('/'));
   await fs.mkdir(dirname(out),{recursive:true});
   await fs.copyFile(p,out,1); // COPYFILE_EXCL; no duplicate file overwrite
  }
 }
 await copy(staging);
}
export async function provisionPython(opts){
 const dir=await fresh('python',opts,s=>buildPython(s,opts),smokePython);return {python:pythonExe(dir)};
}
export async function checkPython(opts){const dir=await getRoot('python',opts);await verifyTree(dir,'python');smokePython(dir);return {python:pythonExe(dir)}}
export async function provisionNatural(opts){
 const dir=await fresh('natural',opts,async stage=>{
  await buildPython(stage,opts);
  const dst=join(stage,'Scripts','site-packages');
  for(const w of pins.wheels){
   const blob=await acquire(w,opts),temp=join(stage,'wheel-'+randomUUID());
   await extractZip(blob,temp,{maxBytes:60_000_000,maxFiles:2000});
   await mergeWheel(temp,dst);
   // Delete only this newly created, checked, nonredirected staging directory.
   if(!same(dirname(temp),stage)||!(await pathReal(temp)).isDirectory())fail('Wheel staging path invalid.');
   await tree(temp);await fs.rm(temp,{recursive:true,force:false});
  }
  const models=join(stage,'models');await fs.mkdir(models);
  for(const p of pins.models)await fs.copyFile(await acquire(p,opts),join(models,p.id),1);
 },smokeNatural);
 return {duplexHome:dir};
}
export async function checkNatural(opts){const dir=await getRoot('natural',opts);await verifyTree(dir,'natural');smokeNatural(dir);return {duplexHome:dir}}
export async function provisionDesktop(opts){
 const dir=await fresh('desktop',opts,async stage=>{
  await extractZip(await acquire(pins.electron,opts),join(stage,'runtime'),{maxBytes:400_000_000,maxFiles:1000});
 },s=>smokeDesktop(join(s,'runtime')));
 return smokeDesktop(join(dir,'runtime'));
}
export async function checkDesktop(opts){const dir=await getRoot('desktop',opts);await verifyTree(dir,'desktop');return smokeDesktop(join(dir,'runtime'))}

async function smokeArt(dir){
 const art=readOriginalMedia(dir,'windows');
 if(!art?.portrait||!art.mark||art.cues.length)fail('Invalid shared-only original image assembly.');
}
export async function provisionArt(opts){
 const dir=await fresh('art',opts,async stage=>{
  for(const p of pins.art)await fs.copyFile(await acquire(p,opts),join(stage,p.id),1);
 },smokeArt);
 return {renderAssets:dir};
}
export async function checkArt(opts){const dir=await getRoot('art',opts);await verifyTree(dir,'art');await smokeArt(dir);return {renderAssets:dir}}

// The product renderer and installer consume the same authoritative pins.
// No extra manifest of sheet/license digests and no assets in source archives.
export async function provisionFish(opts){
 const local=typeof opts?.sourceDir==='string'&&opts.sourceDir.length>0;
 const fetch=opts?.fetchAuthorized===true;
 if(local&&fetch)fail('Fish art requires explicit reviewed local sourceDir OR authorized local-use download (not both).');
 if(!local&&!fetch){
  // Repeat use of a verified existing installation is not a fresh transfer.
  // A missing/damaged directory must not trigger any resource acquisition.
  try{return await checkFish(opts)}catch{fail('Fish art requires explicit reviewed local sourceDir OR authorized local-use download for missing/damaged assets.')}
 }
 let imported;
 if(local){
  const dir=directPath(opts.sourceDir);
  if(!(await pathReal(dir)).isDirectory())fail('Invalid reviewed fish art folder.');
  // Only allowlisted names, reject redirects/hardlinks, validate licenses and
  // dimensions with the exact same production reader used by desktop pet.
  for(const pin of fishPins)await verifyBlob(join(dir,pin.id),pin);
  imported=readFishAssets(dir);
  if(imported.status!=='ready')fail('Reviewed fish assets/licenses failed product validation.');
 }
 const dir=await fresh('fish',opts,async stage=>{
  if(imported){
   for(const {pin,bytes} of imported.files)await fs.writeFile(join(stage,pin.name),bytes,{flag:'wx'});
  }else{
   for(const p of fishPins)await fs.copyFile(await acquire(p,opts),join(stage,p.id),1);
  }
 },smokeFish);
 return {fishAssets:dir};
}
async function smokeFish(dir){
 for(const pin of fishPins)await verifyBlob(join(dir,pin.id),pin);
 const art=readFishAssets(dir);
 if(art.status!=='ready'||art.files.length!==fishPins.length)fail('Fish assets/licenses failed product validation.');
}
export async function checkFish(opts){
 const dir=await getRoot('fish',opts);await verifyTree(dir,'fish');await smokeFish(dir);return {fishAssets:dir};
}
