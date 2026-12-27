// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {directPath,ownedDirectory,atomicJson,lockFile,sha256} from './setup-core.mjs';
import {readStartup,readOriginalMedia} from '../../packages/dsh-companion/src/local-startup.js';
import fishLoader from '../../packages/dsh-companion/desktop-pet/fish-assets.cjs';
import {classicPins,provisionClassic,checkClassic} from './setup-classic.mjs';
import {WORKER_RELEASE,selectWorkerSource} from './setup-worker-release-pin.mjs';
import * as natural from './setup-natural.mjs';
export const REVISION='1535f04c9d1fed71d0a23d41393a53666b307c1a';
const HOSTS=new Set(['0.3.0-rc.5','0.4.0-rc.1']), PNPM='11.28.5', NAMES=['@vox/dsh-memory','@vox/dsh-companion'];
const source=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const under=(child,parent)=>same(child,parent)||path.relative(parent,child)!==''&&!path.relative(parent,child).startsWith('..'+path.sep)&&path.relative(parent,child)!=='..'&&!path.isAbsolute(path.relative(parent,child));
const fail=m=>{throw Error(m)};
const ok=(v,m)=>{if(!v)fail(m)};
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''));
const file=(p)=>fs.existsSync(p)&&fs.lstatSync(directPath(p)).isFile();
const readIf=p=>file(p)?json(p):null;
const spec=(name,rev=REVISION)=>'github:DongyueHAN/vox-assistant-plugin#'+rev+'&path:/packages/'+name.split('/')[1];
const specs=()=>Object.fromEntries(NAMES.map(n=>[n,spec(n)]));
const cleanEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(?:DSH_|VOX_|NPM_CONFIG_|PNPM_|GIT_CONFIG|GIT_DIR$|GIT_WORK_TREE$|GIT_INDEX_FILE$|GIT_ASKPASS$|SSH_ASKPASS$|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$|.*(?:TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD))/i.test(k))));
const receiptName='setup-receipt.json';
export function parse(argv){
 const [action,...rest]=argv;ok(['plan','check','install','repair','uninstall'].includes(action),'Expected Plan, Check, Install, Repair or Uninstall');
 const o={action,level:'text',profile:'vox-local'};const booleans=['existing','accept-zipvoice','offline','shared-art','allow-imported-lab-worker','fetch-fish-art','accept-fish-license'];
 const keys=['level','dsh','home','resources','cache','profile','confirm-existing','worker-zip','worker-sha256','render-assets','fish-assets'];
 const used=new Set();
 for(let i=0;i<rest.length;i++){
  const k=rest[i].slice(2);ok(rest[i].startsWith('--')&&!used.has(k),'Unknown or duplicate option');
  used.add(k);
  if(booleans.includes(k)){o[k]=true;continue}
  ok(keys.includes(k)&&i+1<rest.length&&!rest[i+1].startsWith('--'),'Unknown or missing option: '+k);
  o[k]=rest[++i];
 }
 ok(['text','classic','natural','desktop','all'].includes(o.level),'Invalid deployment level');
 ok(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(o.profile),'Invalid explicit profile');
 for(const k of ['dsh','home','resources','cache'])o[k]=directPath(o[k]);
 for(const [a,b] of [['dsh','home'],['dsh','resources'],['dsh','cache'],['home','resources'],['home','cache']])ok(!under(o[a],o[b])&&!under(o[b],o[a]),'Overlapping DSH/home/resource locations: '+a+'/'+b);
 for(const k of ['home','resources','cache'])ok(!under(o[k],source)&&!under(source,o[k]),'Use dedicated directory outside source');
 ok(!same(o.resources,o.cache)&&!under(o.resources,o.cache),'Cache cannot contain resource root');
 if(o.existing){ok(o['confirm-existing']===o.home+'::'+o.profile,'Existing profile requires exact -ConfirmExistingTarget "'+o.home+'::'+o.profile+'"');}
 else ok(o.profile!=='desktop','Reserved desktop profile requires explicit existing target and confirmation.');
 if(o['render-assets']){o['render-assets']=directPath(o['render-assets']);ok(!o['shared-art'],'Choose explicit local assets OR shared-art, not both');}
 if(o['fish-assets'])o['fish-assets']=directPath(o['fish-assets']);
 ok(!(o['fish-assets']&&o['fetch-fish-art']),'Choose one authorized local fish source OR fixed-source fetch, not both.');
 if(o['worker-zip'])o['worker-zip']=directPath(o['worker-zip']);
 if(o['worker-sha256'])ok(/^[a-f0-9]{64}$/i.test(o['worker-sha256']),'Supply independently verified native worker SHA-256');
 ok(Boolean(o['worker-zip'])===Boolean(o['worker-sha256']),'Worker ZIP and SHA-256 must be supplied together');
 ok(!o['allow-imported-lab-worker']||o['worker-zip'],'Imported lab Worker requires explicit local ZIP and SHA-256');
 return o;
}
function featureSet(level){return {classic:level!=='text',natural:['natural','all'].includes(level),desktop:['desktop','all'].includes(level)}}
function selection(o,previous){
 const f=featureSet(o.level);
 for(const key of Object.keys(f))f[key]=f[key]||previous?.features?.[key]===true;
 f.art=!!(o['shared-art']||previous?.features?.art);
 f.fish=!!(o['fish-assets']||o['fetch-fish-art']||previous?.features?.fish);
 if(f.fish)ok(f.desktop,'Fish assets are optional for desktop/all level only.');
 return f;
}
function profilePaths(o){const home=o.home,dir=directPath(path.join(home,'profiles',o.profile)),manifest=directPath(path.join(dir,'package.json'));return {home,dir,manifest}}
function homePreflight(o,create){
 if(o.existing){ok(fs.existsSync(o.home)&&fs.lstatSync(o.home).isDirectory(),'Existing DSH home absent');const p=profilePaths(o);ok(file(p.manifest),'Existing profile manifest required');return p}
 // Never adopt a nonempty existing DSH home. Owner marker ties exact profile.
 const mark=path.join(o.home,'.vox-isolated-home.json');
 if(fs.existsSync(o.home)){
  ok(fs.lstatSync(o.home).isDirectory(),'Invalid home directory');
  if(file(mark)){const m=json(mark);ok(m.kind==='vox-isolated-local'&&m.version===1&&m.profile===o.profile,'Home owned by another profile');}
  else{ok(!fs.readdirSync(o.home).length,'Nonempty unowned DSH home; use explicit existing mode or a new home');if(create)atomicJson(mark,{kind:'vox-isolated-local',profile:o.profile,version:1})}
 }else if(create){ownedDirectory(o.home,'vox-home-init',true);fs.unlinkSync(path.join(o.home,'.vox-setup-owner.json'));atomicJson(mark,{kind:'vox-isolated-local',profile:o.profile,version:1})}
 return profilePaths(o);
}
function readProfile(p){
 if(!file(p.manifest))return {initialized:false,deps:{},bundles:[]};
 const m=json(p.manifest),deps=m.dependencies??{},bundles=m.dsh?.profile?.bundles;
 ok(deps&&typeof deps==='object'&&!Array.isArray(deps)&&Array.isArray(bundles),'Invalid official profile manifest');
 return {initialized:true,deps,bundles,raw:m};
}
function unrelated(m){const d=structuredClone(m.raw??{});d.dependencies=Object.fromEntries(Object.entries(m.deps).filter(([n])=>!NAMES.includes(n)));d.dsh??={};d.dsh.profile??={};d.dsh.profile.bundles=m.bundles.filter(n=>!NAMES.includes(n));const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;return JSON.stringify(stable(d))}
function verifyOwnedState(o,st){
 if(!st)return;
 ok(st.schema===1&&/^[a-f0-9]{40}$/.test(st.revision)&&st.kind==='vox-setup-receipt'&&same(st.home,o.home)&&same(st.resources,o.resources)&&same(st.dsh,o.dsh)&&st.profile===o.profile&&st.existing===!!o.existing,'Resource directory is bound to a different DSH target');
 ok(['installed','installing','uninstalled'].includes(st.phase)&&st.owned&&Object.keys(st.owned).every(n=>NAMES.includes(n)&&st.owned[n]===spec(n,st.revision)),'Unknown receipt ownership');
 if(st.priorOwned!==undefined)ok(st.phase==='installing'&&st.priorOwned&&typeof st.priorOwned==='object'&&!Array.isArray(st.priorOwned)&&Object.keys(st.priorOwned).every(n=>NAMES.includes(n)&&validateSpec(n,st.priorOwned[n])),'Unknown interrupted-upgrade ownership');
}
function ownState(o){const st=readIf(path.join(o.resources,receiptName));verifyOwnedState(o,st);return st}
function host(o,p,managerRoot){
 const exe=directPath(path.join(o.dsh,'DeepSeek Harness.exe')),rt=path.join(o.dsh,'resources','runtime','primary-runtime','dependencies');
 const node=directPath(path.join(rt,'node','bin','node.exe')),pnpm=directPath(path.join(rt,'pnpm','bin','pnpm.cjs'));
 const cli=path.join(o.dsh,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
 ok(file(exe)&&file(node)&&file(pnpm)&&file(path.join(o.dsh,'resources','app.asar')),'Not a supported complete official Windows DSH installation');
 ok(json(path.join(rt,'pnpm','package.json')).version===PNPM,'Unverified bundled pnpm version');
 const env={...cleanEnv(),ELECTRON_RUN_AS_NODE:'1',DSH_HOME:o.home,CI:'true',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GCM_INTERACTIVE:'Never'};
 const pnroot=path.join(managerRoot,'pnpm-store'),cache=path.join(managerRoot,'pnpm-cache'),scratch=path.join(managerRoot,'user');
 const flags=['--config.store-dir='+pnroot,'--config.cache-dir='+cache,'--config.state-dir='+path.join(managerRoot,'pnpm-state'),'--config.ignore-scripts=true','--config.offline='+Boolean(o.offline)];
 const run=(binary,argv,cwd,custom=env,print=false,timeout=600000)=>{
  const r=spawnSync(binary,argv,{cwd,env:custom,windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024,timeout,stdio:['ignore','pipe','pipe']});
  if(print){if(r.stdout)process.stderr.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr)}
  if(r.error||r.status!==0)fail('Official DSH command failed ('+String(r.status)+'): '+(r.error?.message??(print?'see output above':(r.stderr??'').slice(-700))));
  return r.stdout??'';
 };
 const version=run(exe,['--expose-internals',cli,'--version'],o.dsh,env,false,30000).trim();
 ok(HOSTS.has(version),'Unsupported DSH '+version+'; no version exemption');
 const dsh=(args,cwd=p.dir,print=false)=>run(exe,['--expose-internals',cli,...args],cwd,env,print);
 const prepare=()=>{
  for(const d of [managerRoot,pnroot,cache,scratch]){fs.mkdirSync(d,{recursive:true});directPath(d)}
  for(const n of ['npmrc','npmrc-global','gitconfig']){const f=path.join(scratch,n);if(!fs.existsSync(f))fs.writeFileSync(f,'',{flag:'wx'});ok(file(f),'Invalid setup-specific config file')}
  // All package/project selectors and stores are explicit. pnpm 11 ignores
  // some npm_config_* environment settings. Use the verified --config.* flags.
  Object.assign(env,{HOME:scratch,USERPROFILE:scratch,GIT_CONFIG_GLOBAL:path.join(scratch,'gitconfig'),npm_config_prefix:p.dir,npm_config_ignore_scripts:'true',npm_config_cache:cache,npm_config_store_dir:pnroot,npm_config_userconfig:path.join(scratch,'npmrc'),npm_config_globalconfig:path.join(scratch,'npmrc-global'),PNPM_HOME:path.join(managerRoot,'pnpm-home')});
 };
 const manage=(...args)=>{
  ok(file(p.manifest),'Explicit project manifest required before any pnpm command');
  prepare();
  const pEnv={...env};delete pEnv.ELECTRON_RUN_AS_NODE;
  const prefixArgs=[pnpm,'--dir='+p.dir,...flags];
  const probe=(...a)=>run(node,[...prefixArgs,...a],p.dir,pEnv,false,30000).trim();
  const root=probe('root'),store=probe('store','path'),actualCache=probe('config','get','cache-dir');
  ok(same(root,path.join(p.dir,'node_modules'))&&under(store,pnroot)&&same(actualCache,cache),'Bundled pnpm project/cache preflight mismatch');
  console.error('[pnpm preflight] manifest='+p.manifest+'; node_modules='+root+'; store='+store+'; cache='+actualCache);
  return dsh(['plugin','--profile',o.profile,...args,...flags],p.dir,true);
 };
 const init=()=>{
  if(readProfile(p).initialized)return;
  ok(!o.existing&&!fs.existsSync(p.dir),'Partial/unowned profile; never replace it');
  // Supported host path; --from-default-profile is used only once on fresh home.
  dsh(['--profile',o.profile,'--from-default-profile','web','--dump-config'],o.dsh);
  ok(file(p.manifest),'Official DSH did not initialize profile manifest');
 };
 return {version,manage,init,compose:()=>dsh(['--profile',o.profile,'--dump-config'],p.dir)};
}
function validateSpec(n,s){return typeof s==='string'&&/^github:DongyueHAN\/vox-assistant-plugin#[a-f0-9]{40}&path:\/packages\/(dsh-memory|dsh-companion)$/.test(s)&&s.endsWith('/'+n.split('/')[1])}
function checkPackages(p,expected){
 const m=readProfile(p);
 for(const n of NAMES){
  ok(m.deps[n]===expected[n]&&m.bundles.includes(n),'Missing or wrong pinned plugin: '+n);
  const manifest=path.join(p.dir,'node_modules',...n.split('/'),'package.json');
  ok(fs.existsSync(manifest)&&json(manifest).name===n&&json(manifest).version==='0.1.0','Installed package metadata missing: '+n);
 }
 return m;
}
export function ownsVersion(st,n,s){return typeof s==='string'&&(st?.owned?.[n]===s||st?.phase==='installing'&&st?.priorOwned?.[n]===s)}
function sameProfileVersions(a,b){return unrelated(a)===unrelated(b)&&NAMES.every(n=>a.deps[n]===b.deps[n]&&a.bundles.includes(n)===b.bundles.includes(n))}
function installBundles(o,p,h,st,planned){
 h.init();
 const before=readProfile(p),owned={...st?.owned},priorOwned={},expected=specs();
 for(const n of NAMES){
  const s=before.deps[n];
  if(s===undefined){owned[n]=expected[n];continue}
  ok(validateSpec(n,s),'Existing Vox plugin has a different/unverified source: '+n+'; remove it explicitly using DSH first.');
  ok(s===expected[n]||ownsVersion(st,n,s),'Existing unowned Vox revision differs; setup will not replace it: '+n);
  if(ownsVersion(st,n,s)){owned[n]=expected[n];priorOwned[n]=s;} else ok(before.bundles.includes(n)&&fs.existsSync(path.join(p.dir,'node_modules',...n.split('/'),'package.json')),'Pre-existing unowned Vox package is incomplete; repair it with official DSH first: '+n);
 }
 // Persistent intention is bound to only exact public Vox specs. Crash recovery
 // will never claim an already-installed unowned bundle.
 const pending={...planned,phase:'installing',revision:REVISION,owned,priorOwned};
 atomicJson(path.join(o.resources,receiptName),pending);
 const needs=NAMES.filter(n=>before.deps[n]!==expected[n]||!before.bundles.includes(n)||!fs.existsSync(path.join(p.dir,'node_modules',...n.split('/'),'package.json')));
 const toAdd=o.action==='repair'?NAMES.filter(n=>owned[n]||needs.includes(n)):needs;
 try{
  if(toAdd.length)h.manage('add',...toAdd.map(n=>expected[n]));
  const after=checkPackages(p,expected);
  ok(unrelated(before)===unrelated(after),'Unrelated profile entries changed; use DSH diagnostics before proceeding.');
  if(!o.existing){const dump=h.compose();ok(NAMES.every(n=>dump.includes(n)),'Profile composition is missing Vox bundles')}
 }catch(error){
  // DSH owns its own exact package/lock rollback. For a successfully added
  // but subsequently unverified bundle, compensate only our newly owned names.
  const now=readProfile(p);const remove=NAMES.filter(n=>before.deps[n]===undefined&&owned[n]===expected[n]&&now.deps[n]===expected[n]);
  try{
   if(remove.length)h.manage('remove',...remove);
   const restore=NAMES.filter(n=>before.deps[n]!==undefined&&before.deps[n]!==expected[n]&&ownsVersion(st,n,before.deps[n])&&readProfile(p).deps[n]!==before.deps[n]);
   if(restore.length)h.manage('add',...restore.map(n=>before.deps[n]));
   const final=readProfile(p);
   if(!sameProfileVersions(final,before))console.error('Rollback not identical; preserve interrupted-upgrade ownership, run official DSH repair before retry.');
   else {const rollback=st??{...planned,phase:'uninstalled',owned:{}};atomicJson(path.join(o.resources,receiptName),rollback);console.error('[VoxSetup] previous profile receipt restored after unsuccessful operation');}
  }catch(e){console.error('Bundle compensation failed: '+e.message)}
  throw error;
 }
 return pending;
}
function uninstallBundles(o,p,h,st){
 if(!st||st.phase==='uninstalled'){console.log(JSON.stringify({status:'nothing-owned',retained:['history','memory','configuration','cache']}));return}
 const before=readProfile(p),remove=NAMES.filter(n=>ownsVersion(st,n,before.deps[n]));
 for(const n of NAMES)if((st.owned[n]||st?.priorOwned?.[n])&&before.deps[n]!==undefined&&!ownsVersion(st,n,before.deps[n]))fail('Owned Vox dependency has been replaced externally: '+n+'; refusing to remove it.');
 if(remove.length)h.manage('remove',...remove);
 const after=readProfile(p);
 ok(remove.every(n=>!Object.hasOwn(after.deps,n)&&!after.bundles.includes(n))&&unrelated(before)===unrelated(after),'Official removal incomplete or unrelated profile change');
 const {priorOwned:_prior,...rest}=st;atomicJson(path.join(o.resources,receiptName),{...rest,phase:'uninstalled',owned:{}});
 console.log(JSON.stringify({status:'uninstalled',removed:remove,retained:['DSH history','Vox memory','local runtime','cache','configuration'],external:NAMES.filter(n=>after.deps[n]!==undefined)}));
}
function configRead(o){
 const p=path.join(o.resources,'voice.local.json');
 if(!file(p))return {};
 const value=json(p);
 readStartup({VOX_STARTUP_CONFIG:p});return value;
}
function workerSource(o,features){return selectWorkerSource({classic:features.classic,workerZip:o['worker-zip'],workerSha256:o['worker-sha256'],allowImportedLabWorker:!!o['allow-imported-lab-worker']});}
async function resources(o,features,check=false){
 const worker=workerSource(o,features);
 const opts={root:o.resources,cache:o.cache,offline:!!o.offline,repair:o.action==='repair',signal:o.signal,acceptZipVoiceLicense:!!o['accept-zipvoice'],workerZip:worker?.workerZip,workerSha256:worker?.workerSha256,allowImportedLabWorker:!!o['allow-imported-lab-worker']};
 const result={};
 if(features.classic){
  if(check){Object.assign(result,await checkClassic(opts));await natural.checkPython(opts)}
  else{
   ok(opts.acceptZipVoiceLicense,'ZipVoice Distill model weights are noncommercial. Review https://huggingface.co/k2-fsa/ZipVoice#4-license and pass -AcceptZipVoiceNonCommercial only if applicable.');
   const py=await natural.provisionPython(opts);
   Object.assign(result,await provisionClassic({...opts,python:py.python})); ok(result.workerKind!=='imported-lab-only'||opts.allowImportedLabWorker,'Imported historical lab worker is not a fresh release build. Explicit -AllowImportedLabWorker required for developer-only acceptance.');
  }
 }
 if(features.natural)Object.assign(result,await (check?natural.checkNatural(opts):natural.provisionNatural(opts)));
 if(features.desktop)Object.assign(result,await (check?natural.checkDesktop(opts):natural.provisionDesktop(opts)));
 if(features.art){
  ok(typeof natural.provisionArt==='function','Shared art acquisition not included in this build');
  Object.assign(result,await (check?natural.checkArt(opts):natural.provisionArt(opts)));
 }
 if(features.fish){
  if(check)Object.assign(result,await natural.checkFish(opts));
  else {ok(typeof natural.provisionFish==='function','Fish asset acquisition unavailable');
   Object.assign(result,await natural.provisionFish({...opts,sourceDir:o['fish-assets'],fetchAuthorized:!!o['fetch-fish-art']&&!!o['accept-fish-license']}));
  }
 }
 if(o['render-assets']){readOriginalMedia(o['render-assets'],'windows');result.renderAssets=o['render-assets']}
 return result;
}
function prepareConfig(o,res,st){
 const current=configRead(o),cfg={speechStream:'live',completionCue:'bell',...current};
 for(const name of ['engineRoot','duplexHome','desktopPet']){
  if(res[name]===undefined)continue;
  if(current[name]!==undefined&&JSON.stringify(current[name])!==JSON.stringify(st?.configured?.[name])&&JSON.stringify(current[name])!==JSON.stringify(res[name]))fail('Existing local '+name+' differs from setup-managed value; preserve it and choose fresh ResourceRoot or review configuration first.');
  cfg[name]=res[name];
 }
 if(res.renderAssets!==undefined){if(current.renderAssets&&current.renderAssets!==res.renderAssets&&!o['render-assets']&&current.renderAssets!==st?.configured?.renderAssets){console.warn('Preserving owner-supplied original art.');readOriginalMedia(current.renderAssets,'windows')}else cfg.renderAssets=res.renderAssets}
 if(res.fishAssets!==undefined){if(current.fishAssets&&current.fishAssets!==res.fishAssets&&current.fishAssets!==st?.configured?.fishAssets&&!o['fish-assets']&&!o['fetch-fish-art']){console.warn('Preserving owner fishAssets path; runtime validates and falls back if unavailable.');}else cfg.fishAssets=res.fishAssets;}
 if(cfg.renderAssets)readOriginalMedia(cfg.renderAssets,'windows');
 if(!cfg.renderAssets&&cfg.completionCue!=='bell')cfg.completionCue='bell';
 const config=path.join(o.resources,'voice.local.json');
 const staged=config+'.validate-'+randomUUID();try{atomicJson(staged,cfg);readStartup({VOX_STARTUP_CONFIG:staged});}finally{if(fs.existsSync(staged))fs.unlinkSync(staged);}
 return {config,configured:cfg};
}
function launchFiles(o,st){
 const f=path.join(o.resources,'launch.mjs'),launcher=path.join(o.resources,'Start-Vox.ps1');
 const bundled=path.join(o.dsh,'resources','runtime','primary-runtime','dependencies','node','bin','node.exe');
 const canonical=b=>b.toString('utf8').replace(/\r\n/g,'\n').trimEnd()+'\n'; const digest=b=>createHash('sha256').update(b).digest('hex'); const launchCode=Buffer.from(canonical(fs.readFileSync(path.join(source,'tools','windows','setup-launch.mjs'))),'utf8');
 const pscode=Buffer.from('\uFEFF# Managed Vox launcher. No login or mic permission is granted.\r\n$ErrorActionPreference = \'Stop\'\r\n& \''+bundled.replaceAll("'","''")+'\' (Join-Path $PSScriptRoot \'launch.mjs\')\r\nif ($LASTEXITCODE -ne 0) { throw \'DSH launcher failed\' }\r\n','utf8');
 const launchHashes={};
 for(const [p,data] of [[f,launchCode],[launcher,pscode]]){
  if(fs.existsSync(p)){
   ok(file(p),'Unsafe existing launcher: '+p);const existing=fs.readFileSync(p);
   if(canonical(existing)!==canonical(data)){
    ok(st?.launchHashes?.[path.basename(p)]===digest(existing),'Existing launcher differs from the previous setup-owned version, not overwriting: '+p);
    const tmp=p+'.tmp-'+randomUUID();fs.writeFileSync(tmp,data,{flag:'wx'});fs.renameSync(tmp,p);
   }
  }else fs.writeFileSync(p,data,{flag:'wx'});
  launchHashes[path.basename(p)]=digest(fs.readFileSync(p));
 }
 return {launcher,launchHashes};
}
function plan(o,features,h){
 const worker=workerSource(o,features);
 const pins=[...(worker?.fetchPin?[worker.fetchPin]:[]),...(features.classic?[natural.pins.python,...classicPins]:[]),...(features.natural?[...natural.pins.wheels,...natural.pins.models]:[]),...(features.desktop?[natural.pins.electron]:[]),...(features.art?natural.pins.art??[]:[]),...(features.fish&&o['fetch-fish-art']?natural.fishPins??[]:[])];
 const unique=[...new Map(pins.map(p=>[p.sha256,p])).values()];
 return {action:o.action,target:{dsh:o.dsh,version:h.version,home:o.home,profile:o.profile,resources:o.resources,cache:o.cache,existing:!!o.existing},features,revision:REVISION,plugins:specs(),pinnedNetworkBytes:unique.reduce((n,p)=>n+p.bytes,0),resources:unique.map(({id,url,bytes,sha256,license})=>({id,url,bytes,sha256,license})),worker:worker?{source:worker.source,sha256:worker.workerSha256,...(worker.fetchPin?{url:WORKER_RELEASE.url,bytes:WORKER_RELEASE.bytes,tag:WORKER_RELEASE.tag,buildSource:WORKER_RELEASE.buildSource,manifestSha256:WORKER_RELEASE.manifestSha256,authenticode:'NotSigned'}:{localZip:worker.workerZip}),developerLabException:!!o['allow-imported-lab-worker']}:null,zipVoiceLicense:features.classic?'CC BY-NC; explicit noncommercial acceptance required.':null,art:features.art?'Two authorized local-use images; no license inference or cue download.':'Neutral built-in mark/default bell. Explicit lawful local renderAssets optional.',fishLocalBytes:features.fish?(natural.fishPins??[]).reduce((n,p)=>n+p.bytes,0):0,fishResources:features.fish?(natural.fishPins??[]).map(({id,url,bytes,sha256,license})=>({id,url,bytes,sha256,license,acquisition:o['fetch-fish-art']?'authorized-pinned-fetch':'reviewed-local-or-verified-cache'})):[],fishPolicy:features.fish?'Optional 5 atlas sheets plus 2 license files, owner reviewed local use, no redistribution; explicit license and source required for new import/fetch.':'Not provisioned; runtime neutral blob fallback.',changes:'Plan never creates target or downloads resources. Existing data and cache are retained on uninstall.'}
}
export async function main(argv=process.argv.slice(2),signal){
 ok(process.platform==='win32'&&process.arch==='x64','Windows x64 only');
 const o=parse(argv);o.signal=signal;signal?.throwIfAborted();
 const p=homePreflight(o,false);
 ownedDirectory(o.resources,'vox-resource-root',false);
 ownedDirectory(o.cache,'vox-content-cache',false);
 const st=ownState(o),features=selection(o,st);
 const h=host(o,p,path.join(o.resources,'manager'));
 if(o.action==='plan'){console.log(JSON.stringify(plan(o,features,h),null,2));return}
 if(o.action==='check'){
  ok(st?.phase==='installed','No completed setup receipt');
  const res=await resources(o,features,true);
  checkPackages(p,specs());
  const cfg=configRead(o);if(cfg.renderAssets)readOriginalMedia(cfg.renderAssets,'windows');
  for(const n of ['engineRoot','duplexHome','desktopPet'])if(res[n]!==undefined)ok(JSON.stringify(cfg[n])===JSON.stringify(res[n]),'Startup config differs from verified '+n);
  if(features.fish){ok(fishLoader.readFishAssets(cfg.fishAssets).status==='ready','Configured fish art unavailable or invalid; runtime safely falls back to the blob. Choose a verified source and Repair.');res.fishAssets=cfg.fishAssets;}
  const fishStatus=fishLoader.readFishAssets(cfg.fishAssets).status;
  console.log(JSON.stringify({status:'checked',version:h.version,features,...res,fishConfiguredStatus:fishStatus,plugins:specs(),config:path.join(o.resources,'voice.local.json'),physicalAudioTested:false},null,2));return;
 }
 if(o.action==='uninstall'&&(!st||st.phase==='uninstalled')){console.log('No setup-owned installation; nothing removed.');return}
 if(features.classic&&o.action!=='uninstall')ok(o['accept-zipvoice'],'Explicit noncommercial ZipVoice license acceptance required; no changes made.');
 if(features.fish&&o.action!=='uninstall'&&(o['fish-assets']||o['fetch-fish-art']))ok(o['accept-fish-license'],'Explicit Fish atlas local-use authorization and license acknowledgement required; no changes made.');
 ownedDirectory(o.resources,'vox-resource-root',true);
 const release=lockFile(path.join(o.resources,'.vox-setup.lock'));
 let releaseHome;
 try{
  if(o.action!=='uninstall'){
   if(fs.existsSync(o.home)){ok(!fs.existsSync(path.join(o.home,'.vox-launch.lock')),'Vox host is running or stale launch lock');releaseHome=lockFile(path.join(o.home,'.vox-setup-operation.lock'));}
   ownedDirectory(o.cache,'vox-content-cache',true);
   // Check/provision runtime before touching native profile.
   const res=await resources(o,features);signal?.throwIfAborted();
   const configured=prepareConfig(o,res,st);
   const launched=launchFiles(o,st);
   homePreflight(o,true);
   ok(!fs.existsSync(path.join(o.home,'.vox-launch.lock')),'Vox host is running or stale launch lock; stop/verify recorded PID first');
   releaseHome??=lockFile(path.join(o.home,'.vox-setup-operation.lock'));
   const planned={schema:1,kind:'vox-setup-receipt',home:o.home,resources:o.resources,dsh:o.dsh,profile:o.profile,existing:!!o.existing,features,revision:REVISION,config:configured.config,configured:configured.configured,...launched,phase:'installing'};
   signal?.throwIfAborted();const pending=installBundles(o,p,h,st,planned);
   // Publish new config only after the new native bundles are accepted. A failed upgrade leaves the old startup bytes readable by the old plugin.
   atomicJson(configured.config,configured.configured);readStartup({VOX_STARTUP_CONFIG:configured.config});
   const {priorOwned:_previous,...committed}=pending;const final={...committed,phase:'installed',hostVersion:h.version};
   atomicJson(path.join(o.resources,receiptName),final);
   console.log(JSON.stringify({status:'installed',version:h.version,features,...res,fishConfiguredStatus:fishLoader.readFishAssets(configured.configured.fishAssets).status,config:configured.config,launcher:launched.launcher,plugins:specs(),owned:pending.owned,physicalAudioTested:false},null,2));
  }else{
   ok(fs.existsSync(o.home),'Recorded home missing');
   ok(!fs.existsSync(path.join(o.home,'.vox-launch.lock')),'Vox host is running or stale launch lock; stop/verify recorded PID first');
   releaseHome=lockFile(path.join(o.home,'.vox-setup-operation.lock'));
   uninstallBundles(o,p,h,st);
  }
 }finally{try{releaseHome?.()}finally{release()}}
}
if(import.meta.main){const controller=new AbortController();const stop=()=>controller.abort(Error('Cancelled by operator. Verified cache/staged files retained; no new profile operation will be started.'));process.on('SIGINT',stop);main(process.argv.slice(2),controller.signal).catch(e=>{console.error('[VoxSetup] '+e.message);process.exitCode=1}).finally(()=>process.off('SIGINT',stop));}
