// SPDX-License-Identifier: GPL-3.0-only
// Managed local launcher. User action only; no login/capture permission granted.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const fail=m=>{throw Error(m)};
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
function json(file){
 const st=fs.lstatSync(file);if(!st.isFile()||st.nlink!==1||st.size>1024*1024)fail('Invalid setup launcher metadata');
 return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''));
}
function direct(p){if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p))fail('Redirected launch location');return p}
function lock(file){let fd;try{fd=fs.openSync(file,'wx');fs.writeFileSync(fd,String(process.pid)+'\n');return ()=>{try{fs.closeSync(fd)}finally{fs.unlinkSync(file)}}}catch(e){if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(file)}throw Error('Vox host/setup locked; verify recorded PID and stop normally before clearing. '+e.code)}}
async function main(){
 const owner=json(path.join(root,'.vox-setup-owner.json')),state=json(path.join(root,'setup-receipt.json'));
 if(owner.kind!=='vox-resource-root'||state.kind!=='vox-setup-receipt'||state.phase!=='installed'||!same(state.resources,root)||!same(state.config,path.join(root,'voice.local.json')))fail('Vox setup is not installed in this resource directory.');
 direct(root);direct(state.home);direct(state.dsh);direct(state.config);
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(state.profile)||!/^[a-f0-9]{40}$/.test(state.revision))fail('Invalid profile metadata');
 const p=path.join(state.home,'profiles',state.profile);direct(p);
 const manifest=json(path.join(p,'package.json'));
 for(const n of ['@vox/dsh-memory','@vox/dsh-companion']){
  if(manifest.dependencies?.[n]!=='github:DongyueHAN/vox-assistant-plugin#'+state.revision+'&path:/packages/'+n.split('/')[1]||!manifest.dsh?.profile?.bundles?.includes(n))fail('Selected profile does not contain pinned Vox; run setup Repair.');
 }
 const desktop=state.existing===true&&state.profile==='desktop';
 const rest=process.argv.slice(2),extra=[];
 for(let i=0;i<rest.length;i++){
  if(rest[i]==='--no-open'&&!extra.includes('--no-open')){extra.push(rest[i]);continue}
  if(rest[i]==='--port'&&!extra.includes('--port')&&/^[0-9]{4,5}$/.test(rest[i+1]??'')&&Number(rest[i+1])>=1024&&Number(rest[i+1])<=65535){extra.push(rest[i],rest[++i]);continue}
  fail('Invalid launch option');
 }
 if(desktop&&extra.length)fail('Headless options are for isolated web launch only.');
 const op=lock(path.join(state.home,'.vox-setup-operation.lock'));let releaseHost;
 const forward=()=>console.error('Waiting for the DSH host to shut down normally.');
 try{
  releaseHost=lock(path.join(state.home,'.vox-launch.lock'));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(?:DSH_|VOX_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(k))));
  Object.assign(env,{DSH_HOME:state.home,VOX_STARTUP_CONFIG:state.config});
  const exe=path.join(state.dsh,'DeepSeek Harness.exe'),cli=path.join(state.dsh,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
  if(!desktop)env.ELECTRON_RUN_AS_NODE='1';
  process.on('SIGINT',forward);
  const child=spawn(exe,desktop?[]:['--expose-internals',cli,'--profile',state.profile,...extra],{cwd:state.dsh,env,stdio:'inherit',windowsHide:!desktop});
  const result=await new Promise((res,rej)=>{child.once('error',rej);child.once('close',(code,signal)=>res({code,signal}))});
  if(result.code!==0&&!result.signal)fail('DSH host exited '+result.code);
 }finally{process.off('SIGINT',forward);try{releaseHost?.()}finally{op()}}
}
main().catch(e=>{console.error('[Vox launch] '+e.message);process.exitCode=1});
