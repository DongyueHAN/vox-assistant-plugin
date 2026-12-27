import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const macInputNames=Object.freeze({
  assets:[
    'voice/asr/model.int8.onnx','voice/asr/tokens.txt','voice/silero_vad.onnx',
    ...['reference.txt','reference.wav','profile.json'].map(n=>'voice/studio/'+n),
    'voice/wake-cues/SHA256SUMS',
    ...['libsherpa-onnx-c-api.dylib','libonnxruntime.dylib'].map(n=>'voice/native/'+n),
    ...['decoder.int8.onnx','encoder.int8.onnx','vocos_24khz.onnx','lexicon.txt','tokens.txt'].map(n=>'voice/studio/zipvoice/'+n),
    ...['decoder.int8.onnx','encoder.int8.onnx','joiner.int8.onnx','keywords.txt','tokens.txt','SHA256SUMS'].map(n=>'voice/kws-wenetspeech/'+n),
  ],
  renderer:['portrait.webp','mark.webp','wake-1.pcm','wake-2.pcm','wake-3.pcm'],
  headers:['sherpa-onnx/c-api/c-api.h','onnxruntime_c_api.h'],
});
const SOURCE=[
  'scripts/source-paths.json','platforms/macos/arch/assemble-local.py','platforms/macos/arch/build-client.mjs',
  'platforms/macos/arch/runtime-paths.json','platforms/macos/arch/plugin/package.json',
  'platforms/macos/arch/plugin/LICENSE','platforms/macos/arch/plugin/THIRD-PARTY.md',
  'platforms/macos/arch/rust/Cargo.lock',
];
const profiles=new Set(['base','native','han','guarded']);
const hashRe=/^[a-f0-9]{64}$/u;
const issuesOut=(scope,status,issues,verified=0)=>({
  scope,status,verified,issues,buildRan:false,speechRan:false,hostRan:false,publishable:false,
});
const isObj=v=>v&&Object.getPrototypeOf(v)===Object.prototype;
async function within(root, relative){
  let cur=root;
  for(const name of relative.split('/')){
    cur=path.join(cur,name);
    let st;
    try{st=await lstat(cur)}catch(error){return {issue:error.code==='ENOENT'?'missing':'cannot-read'};}
    if(st.isSymbolicLink())return {issue:'symlink'};
    const last=cur===path.join(root,relative);
    if(last?!st.isFile():!st.isDirectory())return {issue:'wrong-kind'};
    if(last)return {p:cur,size:st.size};
  }
  return {issue:'missing'};
}
async function digest(f){
  const h=createHash('sha256');
  for await(const x of createReadStream(f))h.update(x);
  return h.digest('hex');
}
async function rootOf(p){
  try{const st=await lstat(p);return st.isDirectory()&&!st.isSymbolicLink()?await realpath(p):null}catch{return null}
}
const exec=(cmd,args)=>{
  try{return execFileSync(cmd,args,{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim()}catch{return ''}
};
export async function audit({source,inputs,profile='base',fixture=false}){
  if(!profiles.has(profile))throw Error('bad profile');
  const issues=[];
  const src=await rootOf(source);
  if(!src)issues.push({id:'source',issue:'not-a-real-directory'});
  for(const rel of SOURCE){
    const q=src?await within(src,rel):{issue:'missing'};
    if(q.issue)issues.push({id:rel,issue:q.issue});
  }
  if(Number(process.versions.node.split('.')[0])!==24)issues.push({id:'toolchain/node',issue:'expected-major-24'});
  if(!inputs)return issuesOut('source-only',issues.length?'blocked':'source-layout-verified',issues);
  // The extension recipes are intentionally not yet in the approved repo.
  // Matching the common inputs may not elevate any experimental build.
  if(profile!=='base')issues.push({id:'profile/'+profile,issue:'reviewed-portable-overlay-recipe-not-included'});
  if(!fixture){
    if(process.platform!=='darwin'||process.arch!=='arm64')issues.push({id:'platform',issue:'expected-apple-silicon-macos'});
    else {
      if(exec('/usr/bin/xcrun',['--sdk','macosx','--show-sdk-version'])!=='27.2')
        issues.push({id:'toolchain/apple-sdk',issue:'expected-27.2'});
      if(exec('/usr/bin/xcrun',['--sdk','macosx','--show-sdk-build-version'])!=='26B118')
        issues.push({id:'toolchain/apple-sdk-build',issue:'expected-26B118'});
      if(!/^cargo 1[.]98[.]0(?: |$)/u.test(exec('cargo',['--version'])))
        issues.push({id:'toolchain/cargo',issue:'expected-1.98.0'});
      if(!/^rustc 1[.]98[.]0(?: |$)/u.test(exec('rustc',['--version'])))
        issues.push({id:'toolchain/rustc',issue:'expected-1.98.0'});
    }
  }
  const root=await rootOf(inputs);
  const manifest=root?await within(root,'inputs.local.json'):{issue:'missing'};
  let pins=null;
  if(manifest.issue||manifest.size>128*1024)issues.push({id:'manifest',issue:manifest.issue??'oversize'});
  else{
    try{
      pins=JSON.parse(await readFile(manifest.p,'utf8'));
      if(!isObj(pins)||Object.keys(pins).sort().join()!=='assets,headers,renderer')
        {pins=null;issues.push({id:'manifest',issue:'expected-exact-groups'});}
    }catch{issues.push({id:'manifest',issue:'invalid-json'});}
  }
  let verified=0;
  for(const [group,names] of Object.entries(macInputNames)){
    const kv=isObj(pins?.[group])?pins[group]:{};
    for(const n of Object.keys(kv))if(!names.includes(n))issues.push({id:group,issue:'unknown-manifest-key'});
    for(const n of names){
      const id=group+'/'+n;
      const found=root?await within(root,id):{issue:'missing'};
      if(found.issue)issues.push({id,issue:found.issue});
      const expected=Object.hasOwn(kv,n)?kv[n]:null;
      if(typeof expected!=='string'||!hashRe.test(expected)){issues.push({id,issue:'no-valid-pin'});continue}
      if(found.issue)continue;
      try{
        if(await digest(found.p)!==expected)issues.push({id,issue:'checksum-mismatch'});else verified++;
      }catch{issues.push({id,issue:'cannot-read'});}
    }
  }
  // This is an advisory inventory. The official assembler must still verify
  // independently supplied pins with its strict manifest parser, and then
  // run the clean-source, input, signature and host gates.
  return issuesOut(fixture?'synthetic-fixture':'native-input-inventory',issues.length?'blocked':'inventory-matches-pins',issues,verified);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  if((args.length!==2&&args.length!==4&&args.length!==6)||
     args[0]!=='--source'||(args.length>=4&&args[2]!=='--inputs')||(args.length===6&&args[4]!=='--profile')){
    console.error('usage: node mac-preflight.mjs --source <checkout> [--inputs <local-kit> [--profile base|native|han|guarded]]');
    process.exitCode=2;
  }else{
    const r=await audit({source:args[1],inputs:args[3],profile:args[5]});
    console.log(JSON.stringify(r,null,2));
    if(r.issues.length)process.exitCode=1;
  }
}
