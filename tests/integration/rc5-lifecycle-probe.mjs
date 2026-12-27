// Windows RC.5 lifecycle acceptance: uses the exact one-click script and official
// plugin manager with a disposable DSH_HOME and existing local dependency cache.
import assert from 'node:assert/strict';
import {spawnSync,spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,realpathSync,statSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
if(process.platform!=='win32'||!process.argv[2]){console.log('SKIP: pass installed Windows RC.5 directory.');process.exit(0)}
const root=fileURLToPath(new URL('../../',import.meta.url)),script=join(root,'scripts','vox-dsh.mjs');
const install=resolve(process.argv[2]),exe=join(install,'DeepSeek Harness.exe'),cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const tempBase=realpathSync(tmpdir()),temp=mkdtempSync(join(tempBase,'vox-lifecycle-proof-'));
const home=join(temp,'vox-lifecycle-proof-home'),profile=join(home,'profiles','vox-local'),manifest=join(profile,'package.json');
const env={...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',npm_config_offline:'true',npm_config_ignore_scripts:'true',VOX_LIFECYCLE_PROOF:'1'};
for(const k of Object.keys(env))if(/(TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|^VOX_(?:STARTUP_CONFIG|ENGINE_ROOT|RENDER_ASSETS|DUPLEX_HOME|SPEECH_STREAM)$)/i.test(k))delete env[k];
let child;
const options=['--dsh',install,'--home',home];
function run(program,args,environment=env){
 const r=spawnSync(program,args,{cwd:root,env:environment,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:8e6});
 if(r.status!==0)throw Error('command failed: '+(r.error?.message??'')+' '+(r.stdout??'').slice(-1200)+' '+(r.stderr??'').slice(-1600));
 return r.stdout;
}
function lifecycle(action,...args){return run(process.execPath,[script,action,...options,...args])}
function readManifest(){return JSON.parse(readFileSync(manifest,'utf8'))}
function selected(expected){
 const p=readManifest();for(const b of ['@vox/dsh-memory','@vox/dsh-companion']){assert.equal(Object.hasOwn(p.dependencies??{},b),expected);assert.equal(p.dsh.profile.bundles.includes(b),expected)}
}
async function phase(which,viaLauncher){
 const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise(ok=>s.close(ok));
 const argv=viaLauncher?[script,'start',...options,'--level','text','--config',localConfig,'--no-open','--port',String(port)]:['--expose-internals',cli,'--profile','vox-local','--no-open','--port',String(port)];
 child=spawn(viaLauncher?process.execPath:exe,argv,{cwd:root,env:{...env,VOX_STARTUP_CONFIG:localConfig,VOX_LIFECYCLE_PHASE:which,VOX_PROOF_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']});
 let logs='',exit;
 for(const io of [child.stdout,child.stderr])io.on('data',b=>{logs=(logs+b.toString()).slice(-6000)});
 const closed=new Promise(ok=>child.once('close',c=>{exit=c;ok(c)}));
 const until=Date.now()+90000,result=join(home,which+'.json');
 while(!existsSync(result)||exit===undefined){
   if(Date.now()>until||exit!==undefined&&!existsSync(result))throw Error('phase '+which+' failed: '+logs.replace(/[?&]token=[^ &\r\n]+/giu,'[redacted]').slice(-2100));
   await sleep(100);
 }
 await closed;assert.equal(exit,0);const proof=JSON.parse(readFileSync(result,'utf8'));if(!proof.passed)throw Error(proof.error+'\n'+logs.replace(/[?&]token=[^ &\\r\\n]+/giu,'[redacted]').slice(-3400));
 console.log(JSON.stringify(proof));child=undefined;
}
const localConfig=join(temp,'startup-empty.json');
try{
 // --check must not create the home or marker; initial home is empty.
 writeFileSync(localConfig,'{}\n');
 lifecycle('check','--config',localConfig);assert.ok(!existsSync(home),'check should not create a home');
 const noAdopt=spawnSync(process.execPath,[script,'uninstall','--dsh',install,'--home',temp],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:20000});
 assert.notEqual(noAdopt.status,0);assert.match(noAdopt.stderr,/Nonempty unmarked home/u);
 assert.equal(readFileSync(localConfig,'utf8').trim(),'{}');
 lifecycle('install');selected(true);
 const lock=join(home,'.vox-launch.lock');
 writeFileSync(lock,'fixture running\n',{flag:'wx'});
 try{const busy=spawnSync(process.execPath,[script,'uninstall',...options],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:20000});
 assert.notEqual(busy.status,0);assert.match(busy.stderr,/in use/u);selected(true);
 }finally{unlinkSync(lock)}

 run(exe,['--expose-internals',cli,'plugin','--profile','vox-local','add','link:'+join(root,'tests','support','dsh-mock-llm'),'--offline']);
 const others=readManifest().dsh.profile.bundles.filter(x=>!x.startsWith('@vox/dsh-companion')&&!x.startsWith('@vox/dsh-memory'));
 const proof=new URL('./rc5-lifecycle-fixture.mjs',import.meta.url).href;
 const patch=join(profile,'cordis.patch.yml');
 writeFileSync(patch,[
  '- insert:','    - id: vox-lifecycle-test','      name: '+JSON.stringify(proof),
  '- id: agent-default-model','  config:','    provider: vox-test','    model: mock',''
 ].join('\n'));
 const patchBefore=readFileSync(patch);
 await phase('installed',true);
 const beforeHash=createHash('sha256').update(readFileSync(join(home,'lifecycle-session.json'))).digest('hex');
 lifecycle('uninstall');selected(false);assert.deepEqual(readManifest().dsh.profile.bundles,others);assert.deepEqual(readFileSync(patch),patchBefore);
 lifecycle('uninstall');selected(false); // safe repeat
 await phase('removed',false);
 lifecycle('install');selected(true);
 await phase('reinstalled',true);
 assert.equal(createHash('sha256').update(readFileSync(join(home,'lifecycle-session.json'))).digest('hex'),beforeHash);
 console.log(JSON.stringify({passed:true,officialAddRemove:true,idempotentUninstall:true,unrelatedBundleRetained:true,profilePatchRetained:true,historyAndMemoryRetained:true,actualLauncher:true,unmarkedHomeRefused:true,inUseUninstallRefused:true,checkReadOnly:true}));
}finally{
 if(child&&child.exitCode===null){const c=new Promise(ok=>child.once('close',ok));child.kill();await c}
 // Recursive cleanup only of the verified disposable path we created.
 const actual=realpathSync(temp),rel=relative(tempBase,actual);
 assert.ok(!isAbsolute(rel)&&!rel.startsWith('..')&&basename(actual).startsWith('vox-lifecycle-proof-')&&statSync(actual).isDirectory());
 rmSync(actual,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
