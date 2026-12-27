import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {classicPins,classicFiles,provisionClassic,checkClassic} from './setup-classic.mjs';
test('classic plan pins are exact and no license auto-accept',async()=>{
 assert.equal(classicPins.length,17);
 assert.equal(new Set(classicPins.map(x=>x.id)).size,classicPins.length);
 for(const p of classicPins){assert.match(p.sha256,/^[0-9a-f]{64}$/);assert(p.bytes>0);assert.equal(new URL(p.url).protocol,'https:');assert(p.license)}
 assert.equal(new Set(classicFiles.map(x=>x.id)).size,classicFiles.length);
 const root=path.join(os.tmpdir(),'vox-not-created-classic-'+Date.now());
 await assert.rejects(provisionClassic({root,cache:root+'/cache',offline:true}),/Explicit noncommercial/);
 assert(!fs.existsSync(root));
});
test('wrong worker archive hash refused before model acquisition',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vox-classic-invalid-'));
 const worker=path.join(root,'bad.zip');fs.writeFileSync(worker,'bad');
 try{
  await assert.rejects(provisionClassic({root,cache:path.join(root,'cache'),acceptZipVoiceLicense:true,workerZip:worker,workerSha256:'a'.repeat(64),python:process.execPath}),/digest mismatch/);
  assert(!fs.existsSync(path.join(root,'cache')));assert(!fs.existsSync(path.join(root,'classic')));
 }finally{fs.unlinkSync(worker);fs.rmdirSync(root)}
});
test('unowned existing classic directory is not replaced or traversed',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vox-classic-owner-')),classic=path.join(root,'classic'),file=path.join(classic,'owner-data');
 fs.mkdirSync(classic);fs.writeFileSync(file,'saved');
 try{
  await assert.rejects(provisionClassic({root,cache:path.join(root,'cache'),acceptZipVoiceLicense:true,repair:true}),/ENOENT|receipt/);
  assert.equal(fs.readFileSync(file,'utf8'),'saved');assert(!fs.existsSync(path.join(root,'cache')));
 }finally{fs.unlinkSync(file);fs.rmdirSync(classic);fs.rmdirSync(root)}
});
