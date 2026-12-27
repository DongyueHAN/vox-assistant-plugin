'use strict';
// Optional local-only Beta1 atlas loader. This file publishes pins and source
// attribution, never asset contents. The custom asset license only covers
// YunYueSama's authorized contributions; underlying community reference rights
// are separate. See THIRD-PARTY.md and the two required original license files.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const spec=require('./fish-assets-manifest.json');
const source=Object.freeze(spec.source),pins=Object.freeze(spec.assets.map(p=>Object.freeze(p)));
const folderName='vox-fish-local';
const maxFile=3*1024*1024,maxTotal=8*1024*1024;
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
function localDirectory(s){
  if(typeof s!=='string'||!path.isAbsolute(s)||/^(?:[/\\]{2}|[a-z]+:\/\/)/iu.test(s)||/[\x00-\x1f]/u.test(s))return false;
  return process.platform!=='win32'||/^[a-z]:[\\/]/iu.test(s);
}
function dimensions(b,mime){
  if(mime==='image/png'){
    if(b.length<24||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||b.toString('ascii',12,16)!=='IHDR')return null;
    return [b.readUInt32BE(16),b.readUInt32BE(20)]
  }
  if(mime==='image/webp'){
    // The exact pinned lossless WebP sheets use the VP8L dimension header.
    if(b.length<25||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,16)!=='WEBPVP8L'||b[20]!==0x2f)return null;
    const bits=b.readUInt32LE(21);return [1+(bits&0x3fff),1+((bits>>>14)&0x3fff)]
  }
  return null;
}
function readFishAssets(dir){
  if(!dir)return {status:'unavailable'};
  if(!localDirectory(dir))return {status:'invalid'};
  try{
    const actual=path.resolve(dir),st=fs.lstatSync(actual);
    if(!st.isDirectory()||st.isSymbolicLink()||!same(fs.realpathSync(actual),actual))return {status:'invalid'};
    let total=0;const files=[];
    for(const pin of pins){
      const target=path.join(actual,pin.name),st=fs.lstatSync(target);
      if(!st.isFile()||st.isSymbolicLink()||st.size!==pin.size||st.size>maxFile||!same(fs.realpathSync(target),target))return {status:'invalid'};
      total+=st.size;if(total>maxTotal)return {status:'invalid'};
      const bytes=fs.readFileSync(target);
      if(bytes.length!==pin.size||createHash('sha256').update(bytes).digest('hex')!==pin.sha256)return {status:'invalid'};
      if(pin.mime){const dims=dimensions(bytes,pin.mime);if(!dims||dims[0]!==pin.w||dims[1]!==pin.h)return {status:'invalid'}}
      files.push({pin,bytes});
    }
    return {status:'ready',files}
  }catch(err){return {status:err?.code==='ENOENT'?'unavailable':'invalid'}}
}
const uri=(pin,bytes)=>'data:'+pin.mime+';base64,'+bytes.toString('base64');
function preview(dir){
  const record=readFishAssets(dir);
  if(record.status!=='ready')return {status:record.status};
  const idle=record.files.find(f=>f.pin.name==='idle-front.png');
  return {status:'ready',preview:uri(idle.pin,idle.bytes)}
}
function stageFishAssets(profile,dir){
  const record=readFishAssets(dir);if(record.status!=='ready')return record.status;
  try{
    // The destination belongs only to this child launch's newly allocated
    // temporary profile; never accept a target path from an HTTP/IPC client.
    if(!localDirectory(profile)||!same(fs.realpathSync(profile),path.resolve(profile)))return 'invalid';
    const target=path.join(profile,folderName);
    fs.mkdirSync(target);
    for(const {pin,bytes} of record.files)fs.writeFileSync(path.join(target,pin.name),bytes,{flag:'wx'});
    return 'ready'
  }catch{return 'invalid'}
}
function loadStaged(profile){
  if(!localDirectory(profile))return {status:'invalid'};
  const record=readFishAssets(path.join(profile,folderName));
  if(record.status!=='ready')return {status:record.status};
  return {status:'ready',sheets:record.files.filter(f=>f.pin.mime).map(({pin,bytes})=>({name:pin.name,w:pin.w,h:pin.h,uri:uri(pin,bytes)}))}
}
module.exports={source,pins,folderName,dimensions,readFishAssets,preview,stageFishAssets,loadStaged,maxFile,maxTotal};
