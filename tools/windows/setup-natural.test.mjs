// SPDX-License-Identifier: GPL-3.0-only
// Unit tests only. No network/downloads, OS installation, or DSH state.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pins, provisionPython,checkPython,checkNatural,checkDesktop,checkArt} from './setup-natural.mjs';
test('exact natural version pins agree with production worker requirements',async()=>{
 const req=(await readFile(new URL('./duplex-requirements.txt',import.meta.url),'utf8')).split(/\r?\n/u).filter(x=>x&&!x.startsWith('#')).sort();
 assert.deepEqual(pins.wheels.map(x=>x.id.split('-').slice(0,2).join('==').replaceAll('_','-')).sort(),req);
 const py=await readFile(new URL('../../packages/dsh-companion/voice/duplex/inference.py',import.meta.url),'utf8');
 assert.equal(pins.models.length,4);
 for(const m of pins.models)assert.ok(py.includes('"'+m.id+'": "'+m.sha256+'"'));
 for(const p of [pins.python,...pins.wheels,...pins.models,pins.electron,...pins.art]){
  assert.ok(/^https:\/\//u.test(p.url));assert.ok(/^[0-9a-f]{64}$/u.test(p.sha256));assert.ok(Number.isSafeInteger(p.bytes)&&p.bytes>0);assert.ok(p.license);
 }
 assert.ok(/^[0-9a-f]{64}$/u.test(pins.electronExeSha256));
});
test('absent or unowned runtime not executed or adopted even with repair', {skip:process.platform!=='win32'}, async t=>{
 const dir=await mkdtemp(join(tmpdir(),'vox-natural-unit-'));t.after(()=>rm(dir,{recursive:true,force:false}));
 for(const fn of [checkPython,checkNatural,checkDesktop,checkArt])await assert.rejects(fn({root:dir}),/ENOENT/u);
 const p=join(dir,'python-3.13.17');await mkdir(p);await writeFile(join(p,'owner-data.txt'),'preserve');
 await assert.rejects(provisionPython({root:dir,cache:dir,offline:true,repair:true}),/ENOENT/u);
 assert.equal(await readFile(join(p,'owner-data.txt'),'utf8'),'preserve');
});
test('drive roots and relative paths rejected before changes', {skip:process.platform!=='win32'}, async()=>{
 await assert.rejects(provisionPython({root:'relative',cache:tmpdir(),offline:true}),/absolute local/u);
 await assert.rejects(provisionPython({root:resolve(tmpdir(),'\\'),cache:tmpdir(),offline:true}),/Drive root/u);
});

test('promotion retries only transient Windows sharing failures, never overwrites', {skip:process.platform!=='win32'},async t=>{
 const {moveRuntime}=await import('./setup-natural.mjs');
 const {rename:lrename}=await import('node:fs/promises');
 const dir=await mkdtemp(join(tmpdir(),'vox-natural-move-'));t.after(()=>rm(dir,{recursive:true,force:false}));
 const a=join(dir,'stage'),b=join(dir,'target');await mkdir(a);let count=0;const waits=[];
 await moveRuntime(a,b,{rename:async(f,to)=>{if(++count<3)throw Object.assign(Error('sharing'),{code:'EPERM'});await lrename(f,to)},wait:async n=>{waits.push(n)},waits:[1,2,3]});
 assert.deepEqual(waits,[1,2]);assert.equal(count,3);
 await mkdir(a);
 await assert.rejects(moveRuntime(a,b,{rename:async()=>{throw Error('must not execute')}}),/already exists/u);
 const c=join(dir,'other');
 let nonTransient=0;
 await assert.rejects(moveRuntime(a,c,{rename:async()=>{nonTransient++;throw Object.assign(Error('missing'),{code:'ENOENT'})},wait:async()=>{throw Error('must not wait')}}),/missing/u);
 assert.equal(nonTransient,1);
});

test('fish deployment pins derive exactly from the product manifest and require explicit source',async()=>{
 const {fishPins,provisionFish}=await import('./setup-natural.mjs');
 const product=JSON.parse(await readFile(new URL('../../packages/dsh-companion/desktop-pet/fish-assets-manifest.json',import.meta.url),'utf8'));
 assert.deepEqual(fishPins.map(p=>[p.id,p.bytes,p.sha256]),product.assets.map(p=>[p.name,p.size,p.sha256]));
 assert.equal(fishPins.length,7);assert.ok(fishPins.every(p=>p.url.includes(product.source.commit)));
 await assert.rejects(provisionFish({root:'not-read',fetchAuthorized:false}),/requires explicit/u);
 await assert.rejects(provisionFish({root:'not-read',sourceDir:'not-read',fetchAuthorized:true}),/requires explicit/u);
});
test('missing fish source and bad license hash cannot create runtime or silently adopt', {skip:process.platform!=='win32'},async t=>{
 const {fishPins,provisionFish,checkFish}=await import('./setup-natural.mjs');
 const {readdir}=await import('node:fs/promises');
 const dir=await mkdtemp(join(tmpdir(),'vox-fish-unit-'));t.after(()=>rm(dir,{recursive:true,force:false}));
 const root=join(dir,'runtime'),local=join(dir,'local');await mkdir(local);
 for(const pin of fishPins)await writeFile(join(local,pin.id),'not verified');
 await assert.rejects(provisionFish({root,sourceDir:local}),/mismatch/u);
 await assert.rejects(checkFish({root}),/not present/u);
 assert.deepEqual(await readdir(dir),['local']);
});
