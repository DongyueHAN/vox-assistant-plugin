// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {deflateRawSync,crc32} from 'node:zlib';
import {acquire,verifyBlob,extractZip,ownedDirectory,directPath} from './setup-core.mjs';
import {parse,ownsVersion} from './vox-setup.mjs';
import {WORKER_RELEASE,selectWorkerSource,verifyReleasedWorkerFiles} from './setup-worker-release-pin.mjs';
const hash=d=>createHash('sha256').update(d).digest('hex');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vox-setup-unit-'));
 t.after(()=>{ // No recursive removal: keep disposable unit fixture for evidence.
  assert.ok(path.basename(root).startsWith('vox-setup-unit-'));
 });
 return root;
}
const data=Buffer.from('abcd1234'),pin={id:'fixture',url:'https://example.invalid/test',bytes:data.length,sha256:hash(data)};
const response=(body,status=200,headers={})=>new Response(body,{status,headers});
test('cache hit verifies length/hash, offline miss and wrong blob fail',async t=>{
 const r=fixture(t);
 await assert.rejects(acquire(pin,{cache:r,offline:true}),/missing/);
 const f=await acquire(pin,{cache:r,getResponse:async()=>response(data)});
 assert.equal(await verifyBlob(f,pin),f);
 assert.equal(await acquire(pin,{cache:r,offline:true}),f);
 fs.writeFileSync(f,Buffer.alloc(data.length));
 await assert.rejects(acquire(pin,{cache:r,offline:true}),/mismatch/);
});
test('partial valid range resumes and server 200 restarts safely',async t=>{
 const r=fixture(t),partial=path.join(r,pin.sha256+'.blob.part');fs.writeFileSync(partial,data.subarray(0,3));
 const f=await acquire(pin,{cache:r,getResponse:async(_url,h)=>{
  assert.equal(h.Range,'bytes=3-');return response(data.subarray(3),206,{'content-range':'bytes 3-7/8','content-length':'5'});
 }});
 assert.deepEqual(fs.readFileSync(f),data);
 const r2=fixture(t);fs.writeFileSync(path.join(r2,pin.sha256+'.blob.part'),data.subarray(0,5));
 const f2=await acquire(pin,{cache:r2,getResponse:async(_url,h)=>{assert.equal(h.Range,'bytes=5-');return response(data)}});
 assert.deepEqual(fs.readFileSync(f2),data);
});
test('invalid range and wrong hash never activate blob',async t=>{
 const r=fixture(t);const partial=path.join(r,pin.sha256+'.blob.part');fs.writeFileSync(partial,data.subarray(0,3));
 await assert.rejects(acquire(pin,{cache:r,getResponse:async()=>response(data.subarray(3),206,{'content-range':'bytes 1-7/8'})}),/content range/);
 assert.equal(fs.existsSync(path.join(r,pin.sha256+'.blob')),false);
 const r2=fixture(t);
 await assert.rejects(acquire(pin,{cache:r2,getResponse:async()=>response(Buffer.alloc(data.length))}),/mismatch/);
 assert.equal(fs.existsSync(path.join(r2,pin.sha256+'.blob')),false);
 assert.ok(fs.readdirSync(r2).some(n=>n.includes('.corrupt-')));
});
test('download cancellation leaves no accepted blob or stale lock',async t=>{
 const r=fixture(t),abort=new AbortController(),partial=path.join(r,pin.sha256+'.blob.part');
 fs.writeFileSync(partial,data.subarray(0,2));
 await assert.rejects(acquire(pin,{cache:r,signal:abort.signal,getResponse:async()=>{abort.abort(Error('cancelled'));throw abort.signal.reason}}),/cancelled/);
 assert.deepEqual(fs.readFileSync(partial),data.subarray(0,2));
 assert.ok(!fs.existsSync(path.join(r,pin.sha256+'.blob')));
 assert.ok(!fs.existsSync(path.join(r,pin.sha256+'.blob.lock')));
});
test('rejects oversized response and unsafe pin scheme',async t=>{
 const r=fixture(t);
 await assert.rejects(acquire(pin,{cache:r,getResponse:async()=>response(Buffer.concat([data,Buffer.from('x')]))}),/Oversized/);
 await assert.rejects(acquire({...pin,url:'http://example.invalid/'},{cache:r}),/HTTPS/);
});
function zip(entries){
 let local=[],central=[],offset=0;
 for(const e of entries){
  const name=Buffer.from(e.name),body=Buffer.from(e.data??''),comp=e.method===8?deflateRawSync(body):body;
  const crc=e.badCrc?((crc32(body)+1)>>>0):crc32(body);
  const l=Buffer.alloc(30),c=Buffer.alloc(46);
  l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(e.method??0,8);
  l.writeUInt32LE(crc,14);l.writeUInt32LE(comp.length,18);l.writeUInt32LE(e.claim??body.length,22);l.writeUInt16LE(name.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt16LE(e.method??0,10);
  c.writeUInt32LE(crc,16);c.writeUInt32LE(comp.length,20);c.writeUInt32LE(e.claim??body.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(e.attr??0,38);c.writeUInt32LE(offset,42);
  local.push(l,name,comp);central.push(c,name);offset+=l.length+name.length+comp.length;
 }
 const cd=Buffer.concat(central),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,e]);
}
async function unpack(t,entries,maxBytes=1024){
 const r=fixture(t),archive=path.join(r,'archive.zip'),dest=path.join(r,'dest');fs.writeFileSync(archive,zip(entries));await extractZip(archive,dest,{maxBytes});return {r,dest};
}
test('ZIP accepts bounded regular stored+deflate members',async t=>{
 const {dest}=await unpack(t,[{name:'root/a.txt',data:'a'},{name:'root/b.txt',data:'bbb',method:8}]);
 assert.equal(fs.readFileSync(path.join(dest,'root','a.txt'),'utf8'),'a');assert.equal(fs.readFileSync(path.join(dest,'root','b.txt'),'utf8'),'bbb');
});
test('ZIP preflight rejects traversal, UNC, drive, ADS/device and duplicate/case collision',async t=>{
 for(const name of ['../escape','/absolute','C:/absolute','folder\\escape','folder/NUL.txt','a:stream','foo./x'])await assert.rejects(unpack(t,[{name,data:'x'}]),/Unsafe ZIP/);
 await assert.rejects(unpack(t,[{name:'dir/File',data:'1'},{name:'dir/file',data:'2'}]),/Conflicting/);
 await assert.rejects(unpack(t,[{name:'file',data:'1'},{name:'file/child',data:'2'}]),/Conflicting/);
});
test('ZIP rejects symlink, expansion limit, forged CRC and size',async t=>{
 await assert.rejects(unpack(t,[{name:'link',data:'target',attr:0xa0000000}]),/links/);
 await assert.rejects(unpack(t,[{name:'large',data:'x'.repeat(20),method:8}],5),/uncompressed limit/);
 await assert.rejects(unpack(t,[{name:'bad',data:'xxx',badCrc:true}]),/CRC mismatch/);
 await assert.rejects(unpack(t,[{name:'bad',data:'xxx',method:8,claim:1}]),/expansion/);
});
test('ownership check never adopts unmarked directory and rejects mismatched kind',t=>{
 const r=fixture(t),sub=path.join(r,'owned');
 assert.equal(ownedDirectory(sub,'cache',false),sub);assert.ok(!fs.existsSync(sub));
 ownedDirectory(sub,'cache',true);assert.throws(()=>ownedDirectory(sub,'other',false),/Different owner/);
 fs.writeFileSync(path.join(r,'keep'),'untouched');assert.throws(()=>ownedDirectory(r,'cache',true),/unowned/);
 assert.equal(fs.readFileSync(path.join(r,'keep'),'utf8'),'untouched');
});
test('explicit profile, overlapping root, no automatic daily profile adoption',t=>{
 const r=fixture(t),a=['plan','--dsh',path.join(r,'host'),'--resources',path.join(r,'resources'),'--cache',path.join(r,'cache'),'--home',path.join(r,'home')];
 assert.ok(parse(a).home.endsWith('home'));
 assert.throws(()=>parse([...a,'--profile','desktop']),/Reserved desktop/);
 assert.throws(()=>parse([...a,'--existing','--confirm-existing','wrong']),/exact/);
 assert.throws(()=>parse([...a,'--worker-zip',path.join(r,'worker.zip')]),/together/);
 assert.throws(()=>parse([...a,'--worker-sha256','0'.repeat(64)]),/together/);
 assert.throws(()=>parse([...a,'--allow-imported-lab-worker']),/explicit local ZIP/);
 const b=[...a];b[b.indexOf('--home')+1]=path.join(r,'resources','home');assert.throws(()=>parse(b),/Overlapping/);
});
test('interrupted owned upgrade recognizes only exact old/new owned Vox specs',()=>{
 const n='@vox/dsh-memory',old='github:DongyueHAN/vox-assistant-plugin#7f892368d86702c92cd9ddd2725fb343d11bc80a&path:/packages/dsh-memory',next='github:DongyueHAN/vox-assistant-plugin#1535f04c9d1fed71d0a23d41393a53666b307c1a&path:/packages/dsh-memory';
 const pending={phase:'installing',owned:{[n]:next},priorOwned:{[n]:old}};
 assert.equal(ownsVersion(pending,n,old),true);assert.equal(ownsVersion(pending,n,next),true);
 assert.equal(ownsVersion(pending,n,'link:unowned'),false);assert.equal(ownsVersion(pending,n,undefined),false);
 assert.equal(ownsVersion({...pending,phase:'installed'},n,old),false);
 assert.equal(ownsVersion({phase:'installed',owned:{}},n,next),false);
});
test('Fish source selection requires mutually exclusive local or explicit fetch option',t=>{
 const r=fixture(t),a=['plan','--level','all','--dsh',path.join(r,'host'),'--resources',path.join(r,'resources'),'--cache',path.join(r,'cache'),'--home',path.join(r,'home')];
 const local=path.join(r,'reviewed-fish');
 assert.equal(parse([...a,'--fish-assets',local])['fish-assets'],local);
 assert.equal(parse([...a,'--fetch-fish-art','--accept-fish-license'])['fetch-fish-art'],true);
 assert.throws(()=>parse([...a,'--fish-assets',local,'--fetch-fish-art']),/not both/);
 assert.ok(!fs.existsSync(local)&&!fs.existsSync(path.join(r,'resources')));
});

test('default worker is one exact reviewed release pin, text does not fetch it',()=>{
 const r=WORKER_RELEASE;
 assert.equal(r.url,'https://github.com/DongyueHAN/vox-assistant-plugin/releases/download/worker-win-x64-ede73af/vox-worker-win-x64.zip');
 assert.equal(r.bytes,2029139);
 assert.equal(r.sha256,'fff4e931e582a3cf5fbb48667320d27ab7a41046986ed69972fd101354a66ac0');
 assert.equal(r.buildSource,'ede73af905e54d181756e9596bd84ce024422305');
 assert.equal(selectWorkerSource({classic:false}),null);
 assert.deepEqual(selectWorkerSource({classic:true}),{workerZip:undefined,workerSha256:r.sha256,fetchPin:r,source:'fixed-github-release'});
 assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.files)&&Object.isFrozen(r.files['worker-receipt.json']));
});
test('reviewed local worker override stays local, never redirects to the official download; lab requires pair',t=>{
 const workerZip=path.join(fixture(t),'reviewed.zip'), workerSha256='A'.repeat(64);
 assert.deepEqual(selectWorkerSource({classic:true,workerZip,workerSha256}),{workerZip,workerSha256:'a'.repeat(64),fetchPin:null,source:'reviewed-local-zip'});
 assert.deepEqual(selectWorkerSource({classic:true,workerZip,workerSha256,allowImportedLabWorker:true}),{workerZip,workerSha256:'a'.repeat(64),fetchPin:null,source:'reviewed-local-zip'});
 assert.throws(()=>selectWorkerSource({classic:true,workerSha256}),/together/);
 assert.throws(()=>selectWorkerSource({classic:true,workerZip}),/together/);
 assert.throws(()=>selectWorkerSource({classic:true,allowImportedLabWorker:true}),/explicit reviewed local ZIP/);
});
test('official installed worker refuses forged same-size receipt and binaries, no execution',async t=>{
 const root=fixture(t),native=path.join(root,'native');fs.mkdirSync(native);
 for(const [name,p] of Object.entries(WORKER_RELEASE.files))fs.writeFileSync(path.join(native,name),Buffer.alloc(p.bytes));
 await assert.rejects(verifyReleasedWorkerFiles(root),/Size\/SHA-256 mismatch: official worker/);
});
test('fixed release cache is fail-closed in offline mode if wrong size/hash or absent; no fetch',async t=>{
 const cache=fixture(t);let called=false;
 const getResponse=async()=>{called=true;throw Error('forbidden network')};
 await assert.rejects(acquire(WORKER_RELEASE,{cache,offline:true,getResponse}),/Offline cache missing/);
 fs.writeFileSync(path.join(cache,WORKER_RELEASE.sha256+'.blob'),Buffer.alloc(WORKER_RELEASE.bytes));
 await assert.rejects(acquire(WORKER_RELEASE,{cache,offline:true,getResponse}),/Size\/SHA-256 mismatch/);
 assert.equal(called,false);
});
