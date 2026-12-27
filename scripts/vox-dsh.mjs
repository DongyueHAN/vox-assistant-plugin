#!/usr/bin/env node
// Local Windows RC.5 lifecycle. The official DSH plugin manager owns the profile
// manifest, dependency links and bundle list. We never patch daily DSH data.
import fs from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {dirname,isAbsolute,join,resolve,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readStartup,readOriginalMedia} from '../packages/dsh-companion/src/local-startup.js';

export const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const PROFILE='vox-local', DSH_VERSION='0.3.0-rc.5';
const PNPM_VERSION='11.28.5';
const VERIFIED_HOSTS=new Set([DSH_VERSION,'0.4.0-rc.1']);
const bundles=['@vox/dsh-companion','@vox/dsh-memory'];
const dirs=bundles.map(name=>join(ROOT,'packages',name.split('/')[1]));
const marker='.vox-isolated-home.json';
const notice='Only the explicitly selected Vox isolated home is managed. Daily DSH, history, memory and assets are never deleted.';
function fail(message){throw new Error(message)}
function json(file){return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''))}
function local(value,label){
 if(!value||!isAbsolute(value)||! /^[A-Za-z]:[\\/]/u.test(value)||/[\x00-\x1f]/u.test(value))fail(label+' must be an absolute local Windows path.');
 return resolve(value);
}
function under(child,parent){const rel=relative(parent,child);return rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel))}
function same(a,b){return resolve(a).toLowerCase()===resolve(b).toLowerCase()}
function statDir(dir){return fs.existsSync(dir)&&fs.statSync(dir).isDirectory()}
function homeOptions(value,create){
 const dir=local(value,'--home');
 // Refuse home roots, the repository, system directories, or a redirected
 // root. Never adopt a nonempty unmarked DSH home (including daily homes).
 if(same(dirname(dir),dir)||under(ROOT,dir)||under(dir,ROOT))fail('Use a dedicated directory outside the repository.');
 if(fs.existsSync(dir)){
   if(!statDir(dir)||!same(fs.realpathSync(dir),dir))fail('The home must be a real directory, not a redirect.');
   if(fs.existsSync(join(dir,marker))){
     const markerFile=join(dir,marker);
     if(!fs.lstatSync(markerFile).isFile())fail('Invalid Vox home marker.');
     const meta=json(markerFile);
     if(meta.kind!=='vox-isolated-local'||meta.profile!==PROFILE||meta.version!==1)fail('Invalid Vox home marker. Refusing to adopt it.');
   }else if(fs.readdirSync(dir).length)fail('Nonempty unmarked home: refusing to touch existing DSH data.');
   else if(create)fs.writeFileSync(join(dir,marker),JSON.stringify({kind:'vox-isolated-local',profile:PROFILE,version:1})+'\n',{flag:'wx'});
 }else if(create){
   fs.mkdirSync(dir,{recursive:true});
   if(!same(fs.realpathSync(dir),dir))fail('The home parent redirects. Choose a real local directory.');
   fs.writeFileSync(join(dir,marker),JSON.stringify({kind:'vox-isolated-local',profile:PROFILE,version:1})+'\n',{flag:'wx'});
 }
 const profile=join(dir,'profiles',PROFILE), manifest=join(profile,'package.json');
 for(const candidate of [join(dir,'profiles'),profile,manifest]){
   if(fs.existsSync(candidate)&&!same(fs.realpathSync(candidate),candidate))fail('Redirected profile path: refusing to write.');
 }
 return {dir,profile,manifest};
}
function parse(argv){
 const [action,...rest]=argv;
 if(!['check','install','start','status','uninstall'].includes(action))fail('Usage: node scripts/vox-dsh.mjs <check|install|start|status|uninstall> --dsh <installation> --home <isolated local home> [--level text|classic|natural] [--config <absolute JSON>] [--port <number>] [--no-open]');
 const out={action,level:'text'};
 for(let i=0;i<rest.length;i++){
  const key=rest[i];if(key==='--no-open'){out.noOpen=true;continue}
  if(!['--dsh','--home','--level','--config','--port'].includes(key)||!rest[i+1]||rest[i+1].startsWith('--'))fail('Unknown or incomplete option: '+key);
  out[key.slice(2)]=rest[++i];
 }
 if(!['text','classic','natural'].includes(out.level))fail('--level must be text, classic or natural');
 if(out.port!==undefined&&(!/^\d+$/u.test(out.port)||Number(out.port)<1024||Number(out.port)>65535))fail('--port must be 1024–65535');
 return out;
}
function runSync(executable,args,env,capture=false,timeout=120000){
 const r=spawnSync(executable,args,{cwd:ROOT,env,windowsHide:true,encoding:'utf8',timeout,maxBuffer:8*1024*1024,stdio:capture?['ignore','pipe','pipe']:'inherit'});
 if(r.error||r.status!==0)fail('Command failed ('+String(r.status)+'): '+(r.error?.message??(capture?(r.stderr??'').slice(-1200):'See the console above.')));
 return r.stdout??'';
}
function fileExists(dir,file){try{return fs.statSync(join(dir,file)).isFile()}catch{return false}}
function localHealth(env,level){
 const startup=readStartup(env);
 if(startup.renderAssets){
  try{readOriginalMedia(startup.renderAssets);console.log('Pinned artwork/cues: verified.')}
  catch{console.warn('Artwork/cues failed verification; DSH will use neutral UI.');}
 }else console.log('Artwork/cues: optional, neutral UI available.');
 if(level==='text'){console.log('Text & memory: no audio binaries or Python installation required.');return}
 const dir=startup.engineRoot??join(ROOT,'packages','dsh-companion','voice');
 const required=['native/xiaoziears.exe','native/xiaozitts.exe','native/onnxruntime.dll','native/sherpa-onnx-c-api.dll','silero_vad.onnx','asr/tokens.txt','studio/profile.json','studio/reference.wav','studio/reference.txt','studio/zipvoice/encoder.int8.onnx','studio/zipvoice/decoder.int8.onnx','studio/zipvoice/tokens.txt','studio/zipvoice/lexicon.txt','studio/zipvoice/vocos_24khz.onnx'];
 if(!fileExists(dir,'asr/model.int8.onnx'))required.push('asr/encoder.int8.onnx','asr/decoder.int8.onnx');
 const missing=required.filter(f=>!fileExists(dir,f));
 if(missing.length)fail('Classic ASR/TTS inputs missing: '+missing.join(', '));
 const profile=json(join(dir,'studio','profile.json'));
 if(!profile||typeof profile!=='object'||!fs.readFileSync(join(dir,'studio','reference.txt'),'utf8').trim())fail('Invalid reference transcript/profile.');
 console.log('Classic voice inputs: present (no native worker was launched; this is not device or ABI validation).');
 const wake=['encoder.int8.onnx','decoder.int8.onnx','joiner.int8.onnx','tokens.txt','keywords.txt'];
 console.log('Local wake: '+(wake.every(x=>fileExists(dir,'kws-wenetspeech/'+x))?'inputs present':'optional inputs missing'));
 if(!fileExists(dir,'studio/zipvoice/english-words.txt'))console.log('Optional English pronunciation dictionary missing.');
 if(level!=='natural')return;
 const duplex=startup.duplexHome;
 if(!duplex)fail('Natural duplex requires duplexHome in the startup configuration.');
 const python=join(duplex,'Scripts','python.exe'),models=join(duplex,'models');
 if(!fileExists(duplex,'Scripts/python.exe'))fail('The CPython 3.13 x64 external environment is missing.');
 const pins=fs.readFileSync(join(ROOT,'tools','windows','duplex-requirements.txt'),'utf8').split(/\r?\n/u).filter(x=>x&&!x.startsWith('#')).map(x=>x.trim().split('=='));
 const check='import sys, struct, importlib.metadata as m, json; assert sys.version_info[:2]==(3,13) and struct.calcsize("P")==8; pins=json.loads(sys.argv[1]); assert all(m.version(n)==v for n,v in pins), "duplex dependencies mismatch"';
 runSync(python,['-I','-B','-c',check,JSON.stringify(pins)],env,true,20000);
 const hasPip=runSync(python,['-I','-B','-c','import importlib.util; print(int(importlib.util.find_spec(\"pip\") is not None))'],env,true,20000).trim()==='1';
 if(hasPip)runSync(python,['-I','-B','-m','pip','check'],env,true,20000);
 else console.log('Provisioning tool pip not present in this ready runtime; exact installed metadata and worker initialization are still checked.');
 // models are checksum-validated by the same worker used in production,
 // which emits ready and exits on EOF; no capture/playback is started.
 const output=runSync(python,['-I','-B','-u','-X','utf8',join(ROOT,'packages','dsh-companion','voice','duplex','worker.py'),models],env,true,45000);
 if(!output.split(/\r?\n/u).some(s=>{try{return JSON.parse(s).t==='ready'}catch{return false}}))fail('Natural duplex worker did not initialize.');
 console.log('Natural duplex: Python pins, worker/model checksum and ready verified without audio hardware (pip check when available).');
}
function manifestStatus(h){
 if(!fs.existsSync(h.manifest))return {initialized:false,installed:[],selected:[]};
 const p=json(h.manifest),deps=p.dependencies??{},selected=p.dsh?.profile?.bundles;
 if(!Array.isArray(selected))fail('Unexpected DSH profile manifest.');
 // A duplicate link from another checkout must not be silently replaced.
 const installed=bundles.filter(b=>Object.hasOwn(deps,b));
 return {initialized:true,installed,selected,deps};
}
function cleanLock(file,fd){
 try{fs.closeSync(fd)}finally{try{fs.unlinkSync(file)}catch{}}
}
export async function main(argv=process.argv.slice(2)){
 if(process.platform!=='win32'||process.arch!=='x64')fail('This one-click launcher is Windows x64 only. See the Mac assembly notes.');
 if(Number(process.versions.node.split('.')[0])<22)fail('Use Node 24 LTS (minimum Node 22).');
 const o=parse(argv),install=local(o.dsh,'--dsh');
 const exe=join(install,'DeepSeek Harness.exe'),runtime=join(install,'resources','runtime');
 const cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
 const env={...process.env,ELECTRON_RUN_AS_NODE:'1',npm_config_offline:'true',npm_config_ignore_scripts:'true'};
 // Do not pass inherited profile selectors. Only the explicit home is selected.
 env.DSH_HOME=local(o.home,'--home');
 if(o.config)env.VOX_STARTUP_CONFIG=local(o.config,'--config');
 if(!fileExists(install,'DeepSeek Harness.exe')||!fileExists(join(install,'resources'),'app.asar'))fail('Invalid DSH installation directory.');
 const bundled=json(join(runtime,'primary-runtime','dependencies','pnpm','package.json')).version;
 if(bundled!==PNPM_VERSION)fail('Unverified bundled pnpm '+bundled+' (expected '+PNPM_VERSION+').');
 const dsh=(args,capture=false)=>runSync(exe,['--expose-internals',cli,...args],env,capture);
 const v=dsh(['--version'],true).trim();
 if(!VERIFIED_HOSTS.has(v))fail('Unverified host '+v+' (expected '+[...VERIFIED_HOSTS].join(' or ')+'). No version exemptions will be set.');
 if(o.action==='check'||o.action==='install'||o.action==='start'){
  const memory=json(join(dirs[1],'package.json'));
  const localZod=join(dirs[1],'node_modules','zod','package.json');
  if(!fs.existsSync(localZod)||json(localZod).version!==memory.dependencies.zod)fail('Pinned repository dependencies missing. From the repository root run pnpm install --frozen-lockfile first.');
  const client=join(dirs[0],'client.js');if(!fs.existsSync(client))fail('Missing tracked companion client.js.');
  if(o.action!=='install')localHealth(env,o.level);
  else console.log('Install-only does not require voice assets or a configured model.');
 }
 const checkHome=homeOptions(env.DSH_HOME,false);
 if(o.action==='check'||o.action==='status'){
  const status=manifestStatus(checkHome);
  console.log('DSH '+v+'; bundled pnpm '+bundled+'; '+JSON.stringify({initialized:status.initialized,voxDependencies:status.installed,voxBundles:status.selected.filter(b=>bundles.includes(b))}));
  console.log('Model route must still be configured in your selected DSH instance; no remote model call made.');
  return;
 }
 if(o.action==='uninstall'&&!fs.existsSync(join(checkHome.dir,marker))){
  console.log('No initialized Vox home; nothing removed.');return;
 }
 const h=homeOptions(env.DSH_HOME,true);
 const lock=join(h.dir,'.vox-launch.lock');let fd;
 try{fd=fs.openSync(lock,'wx');fs.writeFileSync(fd,String(process.pid)+'\n')}catch{if(fd!==undefined)cleanLock(lock,fd);fail('Vox home is in use or a previous shutdown left a lock. Stop its host and verify the recorded PID before removing the lock.')}
 const manage=(...args)=>dsh(['plugin','--profile',PROFILE,...args]);
 try{
  const before=manifestStatus(h);
  if(o.action==='uninstall'){
   if(before.installed.length)manage('remove',...before.installed);
   const after=manifestStatus(h);
   if(after.installed.length||after.selected.some(b=>bundles.includes(b)))fail('The official manager did not fully remove both bundles; inspect its diagnostics.');
   console.log('Only Vox dependencies and bundle registrations removed. '+notice);return;
  }
  if(!before.initialized){
   // --from-default-profile REPLACES an existing profile. Only use it on
   // a never-initialized path; fail rather than replacing partial state.
   if(fs.existsSync(h.profile))fail('Partial profile exists; inspect it first. Refusing to replace it.');
   dsh(['--profile',PROFILE,'--from-default-profile','web','--dump-config'],true);
  }
  const existing=manifestStatus(h);
  for(const b of existing.installed){
   const expected=dirs[bundles.indexOf(b)],spec=existing.deps[b];
   if(typeof spec!=='string'||!spec.startsWith('link:')||!same(resolve(h.profile,spec.slice(5)),expected))
    fail('Existing '+b+' comes from a different source; remove it explicitly before replacing it.');
  }
  if(!bundles.every(b=>existing.installed.includes(b)&&existing.selected.includes(b))){
    manage('add',...dirs.map(p=>'link:'+p),'--offline');
  }
  const after=manifestStatus(h);
  if(!bundles.every(b=>after.installed.includes(b)&&after.selected.includes(b)))fail('Official manager did not select both Vox bundles.');
  const dump=dsh(['--profile',PROFILE,'--dump-config'],true);
  if(!dump.includes('@vox/dsh-companion')||!dump.includes('@vox/dsh-memory'))fail('Composed profile is missing Vox definitions.');
  console.log('Official DSH manager: both Vox bundles linked and present in composition.');
  console.log('Use DSH settings to select/test a usable default model. Model credentials are not managed here.');
  if(o.action==='install')return;
  // The Web profile is the GUI entry backed by the actual installed desktop
  // runtime. Keep this process attached; exit the host before uninstall.
  const args=['--expose-internals',cli,'--profile',PROFILE];
  if(o.port)args.push('--port',o.port);
  if(o.noOpen)args.push('--no-open');
  const child=spawn(exe,args,{cwd:ROOT,env,stdio:'inherit',windowsHide:true});
  const forward=()=>{console.log('Waiting for DSH console shutdown to finish.');};
  // On Windows the shared console delivers Ctrl+C to DSH's own signal handler.
  // Avoid forcibly killing the host while it may be persisting a Session.
  process.on('SIGINT',forward);
  try{const result=await new Promise((ok,no)=>{child.once('error',no);child.once('close',(code,signal)=>ok({code,signal}))});if(result.code!==0&&!result.signal)fail('DSH host exited '+result.code);}
  finally{process.off('SIGINT',forward)}
 }finally{cleanLock(lock,fd)}
}
if(import.meta.main){main().catch(e=>{console.error('[vox lifecycle] '+e.message);process.exitCode=1})}
