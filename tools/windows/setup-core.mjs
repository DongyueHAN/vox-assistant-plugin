// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {createInflateRaw, crc32} from 'node:zlib';
import {Transform, Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const MAX_BLOB = 8*1024**3;
const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const fail=m=>{throw new Error(m)};
export function absoluteLocal(p) {
 if(typeof p!=='string'||!path.isAbsolute(p)|| (process.platform==='win32'&&!/^[A-Za-z]:[\\/]/.test(p))||/[\x00-\x1f]/u.test(p))fail('Expected absolute local path');
 return path.resolve(p);
}
export function directPath(p) {
 p=absoluteLocal(p);
 let existing=p;
 while(true){try{const st=fs.lstatSync(existing);if(st.isSymbolicLink())fail('Redirected local path: '+existing);break}catch(e){if(e.code!=='ENOENT')throw e;const parent=path.dirname(existing);if(parent===existing)throw e;existing=parent}}
 if(!same(fs.realpathSync(existing),existing))fail('Redirected local path: '+existing);
 return p;
}
export function ownedDirectory(p,kind,create=false) {
 p=directPath(p);
 const reserved=[process.env.USERPROFILE,process.env.HOME,process.env.WINDIR,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA,process.env.APPDATA].filter(Boolean);
 if(path.dirname(p)===p||reserved.some(x=>same(x,p)))fail('Dedicated directory required');
 const mark=path.join(p,'.vox-setup-owner.json');
 if(!fs.existsSync(p)){if(!create)return p;fs.mkdirSync(p,{recursive:true});directPath(p)}
 if(!fs.lstatSync(p).isDirectory())fail('Directory required: '+p);
 if(fs.existsSync(mark)){
  const st=fs.lstatSync(mark);
  if(!st.isFile()||st.nlink!==1||st.size>2048)fail('Invalid setup owner marker');
  const v=JSON.parse(fs.readFileSync(mark,'utf8'));if(v.kind!==kind||v.schema!==1)fail('Different owner or marker schema: '+p);
 }else{
  if(fs.readdirSync(p).length)fail('Nonempty unowned directory: '+p);
  if(create)fs.writeFileSync(mark,JSON.stringify({schema:1,kind})+'\n',{flag:'wx'});
 }
 return p;
}
export async function sha256(file) {
 const st=fs.lstatSync(directPath(file));if(!st.isFile()||st.nlink!==1)fail('Expected unlinked regular file: '+file);
 const h=createHash('sha256');for await(const b of fs.createReadStream(file))h.update(b);return h.digest('hex');
}
export async function verifyBlob(file,pin){
 const st=fs.lstatSync(directPath(file));
 if(!st.isFile()||st.nlink!==1||st.size!==pin.bytes||await sha256(file)!==pin.sha256.toLowerCase())fail('Size/SHA-256 mismatch: '+pin.id);
 return file;
}
function validatePin(pin){
 if(!pin||typeof pin.id!=='string'||!pin.id||!Number.isSafeInteger(pin.bytes)||pin.bytes<1||pin.bytes>MAX_BLOB||!(/^[a-f0-9]{64}$/i.test(pin.sha256??'')))fail('Invalid resource pin');
 const u=new URL(pin.url);
 if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443'))fail('Approved resource must use HTTPS');
 return u;
}
function lockFile(file){
 directPath(file);
 let fd;
 try{fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid,time:new Date().toISOString()}));}
 catch(e){if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(file)}throw Error('Resource lock exists or not writable: '+file+'; verify PID and stop owner before clearing. '+e.code)}
 return ()=>{fs.closeSync(fd);fs.unlinkSync(file)};
}
async function get(uri,headers,signal){
 let u=uri;
 for(let i=0;i<8;i++){
  if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443'))fail('Rejected non-HTTPS redirect');
  const res=await fetch(u,{redirect:'manual',signal,headers:{'Accept-Encoding':'identity','User-Agent':'VoxSetup/1',...headers}});
  if([301,302,303,307,308].includes(res.status)){
   const dest=res.headers.get('location');await res.body?.cancel();if(!dest)fail('Missing redirect');u=new URL(dest,u);continue;
  }
  return res;
 }
 fail('Too many redirects');
}
export async function acquire(pin,{cache,offline=false,signal,getResponse}={}){
 const uri=validatePin(pin), dir=directPath(cache);
 if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true});
 directPath(dir);
 if(!fs.lstatSync(dir).isDirectory())fail('Cache is not a directory');
 const digest=pin.sha256.toLowerCase(), blob=path.join(dir,digest+'.blob'), part=blob+'.part'; directPath(blob);directPath(part);
 if(fs.existsSync(blob)){
  try{await verifyBlob(blob,pin);console.error('[cache hit] '+pin.id);return blob}catch(e){if(offline)throw e}
 }
 if(offline)fail('Offline cache missing verified blob: '+pin.id);
 const release=lockFile(blob+'.lock');
 try{
  // Never overwrite an existing suspect object or follow redirects/reparse points.
  if(fs.existsSync(blob)){try{return await verifyBlob(blob,pin)}catch(e){directPath(blob);if(!fs.lstatSync(blob).isFile())throw e;fs.renameSync(blob,blob+'.corrupt-'+randomUUID())}}
  for(let i=0;i<3;i++){
   try{
    signal?.throwIfAborted();
    let offset=0;
    if(fs.existsSync(part)){
     const st=fs.lstatSync(directPath(part));
     if(!st.isFile()||st.nlink!==1)fail('Invalid partial cache file');
     offset=st.size;
     if(offset>pin.bytes){fs.renameSync(part,part+'.oversize-'+randomUUID());offset=0}
    }
    if(offset<pin.bytes){
     console.error('[download '+offset+'/'+pin.bytes+'] '+pin.id);
     const reqSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(30*60*1000)]):AbortSignal.timeout(30*60*1000);
     const res=await (getResponse??get)(uri,offset?{Range:'bytes='+offset+'-'}:{},reqSignal);
     try{
      if(res.status===200)offset=0;
      else if(res.status===206&&offset>0){
       const header=res.headers.get('content-range')??'';
       if(header!=='bytes '+offset+'-'+(pin.bytes-1)+'/'+pin.bytes)fail('Unexpected content range');
      }else fail('Download HTTP '+res.status+' for '+pin.id);
      const enc=res.headers.get('content-encoding');if(enc&&enc!=='identity')fail('Unexpected content encoding');
      const len=res.headers.get('content-length');if(len!==null&&Number(len)!==pin.bytes-offset)fail('Unexpected download length');
      let n=offset;
      directPath(part);const output=fs.createWriteStream(part,{flags:fs.existsSync(part)?(offset?'a':'w'):'wx'});
      const bound=new Transform({transform(chunk,_,cb){n+=chunk.length;if(n>pin.bytes)cb(Error('Oversized download'));else cb(null,chunk)}});
      await pipeline(res.body,bound,output,{signal:reqSignal});
      if(n!==pin.bytes)fail('Truncated download');
     }catch(e){try{await res.body?.cancel()}catch{};throw e}
    }
    try{await verifyBlob(part,pin)}catch(e){fs.renameSync(part,part+'.corrupt-'+randomUUID());throw e}
    fs.renameSync(part,blob);console.error('[verified] '+pin.id);return blob;
   }catch(e){if(signal?.aborted||i===2)throw e;console.error('[retry] '+pin.id+': '+e.message)}
  }
 }finally{release()}
}
// ZIP32 only, exact pinned blob should be verified before calling this. Reject links,
// path traversal, alternate streams, device names, duplicate/case-clashing names,
// bad local headers, overlaps, excessive uncompressed size and actual CRC mismatches.
function zipName(raw) {
 const n=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 if(!n||n.includes('\\')||n.startsWith('/')||/[\x00-\x1f<>:"|?*]/u.test(n))fail('Unsafe ZIP member');
 const dir=n.endsWith('/'), parts=n.replace(/\/$/,'').split('/');
 for(const p of parts)if(!p||p==='.'||p==='..'||/[. ]$/u.test(p)||/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(p))fail('Unsafe ZIP member');
 return {n,dir,parts};
}
function readAt(fd,len,pos){const b=Buffer.alloc(len);let i=0;while(i<len){const n=fs.readSync(fd,b,i,len-i,pos+i);if(!n)fail('Truncated ZIP');i+=n}return b}
function zipEntries(fd,size,{maxBytes,maxFiles}){
 const start=Math.max(0,size-65557),tail=readAt(fd,size-start,start);let e=-1;
 for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){e=i;break}
 if(e<0)fail('ZIP end missing');
 const disk=tail.readUInt16LE(e+4),centralDisk=tail.readUInt16LE(e+6),diskCount=tail.readUInt16LE(e+8),count=tail.readUInt16LE(e+10),length=tail.readUInt32LE(e+12),offset=tail.readUInt32LE(e+16);
 if(disk||centralDisk||count!==diskCount||!count||count>maxFiles||count===0xffff||length>32*1024**2||offset+length!==start+e)fail('Unsupported/spanned/oversized ZIP directory');
 const c=readAt(fd,length,offset), list=[], names=new Map();let p=0,total=0;
 const claim=(parts,kind,explicit)=>{let key=parts.join('/').toLowerCase(),raw=parts.join('/'),old=names.get(key);if(old&&(old.raw!==raw||old.kind!==kind||old.explicit&&explicit))fail('Conflicting ZIP paths');names.set(key,{raw,kind,explicit:!!(explicit||old?.explicit)})};
 for(let i=0;i<count;i++){
  if(p+46>length||c.readUInt32LE(p)!==0x02014b50)fail('Invalid ZIP entry');
  const flags=c.readUInt16LE(p+8),method=c.readUInt16LE(p+10),crc=c.readUInt32LE(p+16),compressed=c.readUInt32LE(p+20),plain=c.readUInt32LE(p+24),nameLen=c.readUInt16LE(p+28),extraLen=c.readUInt16LE(p+30),commentLen=c.readUInt16LE(p+32),diskStart=c.readUInt16LE(p+34),attr=c.readUInt32LE(p+38),loc=c.readUInt32LE(p+42),end=p+46+nameLen+extraLen+commentLen;
  if(end>length||!nameLen||diskStart||flags&~0x080e||![0,8].includes(method)||compressed===0xffffffff||plain===0xffffffff)fail('Unsupported ZIP flags or sizes');
  const raw=c.subarray(p+46,p+46+nameLen), n=zipName(raw);
  const type=(attr>>>16)&0xf000;if(type&&type!==(n.dir?0x4000:0x8000))fail('ZIP links/special files prohibited');
  if(n.dir&&(compressed||plain)||method===0&&compressed!==plain)fail('Invalid ZIP member size');
  for(let j=1;j<n.parts.length;j++)claim(n.parts.slice(0,j),'dir',false);
  claim(n.parts,n.dir?'dir':'file',true);
  total+=plain;if(total>maxBytes)fail('ZIP uncompressed limit exceeded');
  if(loc+30>offset)fail('Invalid local ZIP offset');
  const local=readAt(fd,30,loc);
  if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(6)!==flags||local.readUInt16LE(8)!==method||local.readUInt16LE(26)!==nameLen)fail('ZIP local header mismatch');
  if(!readAt(fd,nameLen,loc+30).equals(raw))fail('ZIP names differ');
  if(!(flags&8)&&(local.readUInt32LE(14)!==crc||local.readUInt32LE(18)!==compressed||local.readUInt32LE(22)!==plain))fail('ZIP local size/CRC mismatch');
  const data=loc+30+nameLen+local.readUInt16LE(28);if(data+compressed>offset)fail('ZIP data out of bounds');
  list.push({...n,crc,method,compressed,plain,loc,data});p=end;
 }
 if(p!==length)fail('Unexpected ZIP trailing directory content');
 const ranges=[...list].sort((a,b)=>a.loc-b.loc);
 for(let i=1;i<ranges.length;i++)if(ranges[i-1].data+ranges[i-1].compressed>ranges[i].loc)fail('Overlapping ZIP members');
 return list;
}
export async function extractZip(blob,dest,{maxBytes,maxFiles=20000}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BLOB||!Number.isInteger(maxFiles)||maxFiles<1||maxFiles>65534)fail('Explicit bounded ZIP limits required');
 dest=directPath(dest);blob=directPath(blob);
 if(fs.existsSync(dest)&&(!fs.lstatSync(dest).isDirectory()||fs.readdirSync(dest).length))fail('ZIP destination must be fresh');
 const st=fs.lstatSync(blob);if(!st.isFile()||st.nlink!==1||st.size<22||st.size>MAX_BLOB)fail('Invalid archive');
 const fd=fs.openSync(blob,'r');let list;
 try{list=zipEntries(fd,st.size,{maxBytes,maxFiles})}finally{fs.closeSync(fd)}
 fs.mkdirSync(dest,{recursive:true});directPath(dest);
 for(const e of list){
  const target=path.join(dest,...e.parts);
  if(e.dir){fs.mkdirSync(target,{recursive:true});continue}
  fs.mkdirSync(path.dirname(target),{recursive:true});directPath(path.dirname(target));
  if(!e.compressed){if(e.plain||e.crc)fail('Bad empty ZIP member');fs.writeFileSync(target,'',{flag:'wx'});continue}
  let size=0, crc=0;
  const bound=new Transform({transform(chunk,_,cb){size+=chunk.length;if(size>e.plain)cb(Error('ZIP expansion exceeds manifest'));else{crc=crc32(chunk,crc);cb(null,chunk)}}});
  await pipeline(fs.createReadStream(blob,{start:e.data,end:e.data+e.compressed-1}),...(e.method===8?[createInflateRaw()]:[]),bound,fs.createWriteStream(target,{flags:'wx'}));
  if(size!==e.plain||crc!==e.crc)fail('ZIP extracted size/CRC mismatch: '+e.n);
 }
 return list.map(e=>({name:e.n,bytes:e.plain}));
}
export function atomicJson(file,value){
 file=directPath(file);const dir=path.dirname(file);fs.mkdirSync(dir,{recursive:true});directPath(dir);
 if(fs.existsSync(file)&&(!fs.lstatSync(file).isFile()||fs.lstatSync(file).nlink!==1))fail('Unsafe existing JSON');
 const tmp=file+'.tmp-'+randomUUID();fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});fs.renameSync(tmp,file);
}
export {lockFile};
