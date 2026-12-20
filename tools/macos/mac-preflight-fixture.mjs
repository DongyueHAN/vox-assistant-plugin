import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,unlink,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {audit,macInputNames} from './mac-preflight.mjs';

const temp=await mkdtemp(join(tmpdir(),'xiaozi-synthetic-preflight-'));
const source=join(temp,'checkout'),inputs=join(temp,'kit');
const inventory=[
  'scripts/source-paths.json','platforms/macos/arch/assemble-local.py','platforms/macos/arch/build-client.mjs',
  'platforms/macos/arch/runtime-paths.json','platforms/macos/arch/plugin/package.json',
  'platforms/macos/arch/plugin/LICENSE','platforms/macos/arch/plugin/THIRD-PARTY.md','platforms/macos/arch/rust/Cargo.lock',
];
const mk=async(p,body)=>{await mkdir(dirname(p),{recursive:true});await writeFile(p,body,{mode:0o600})};
const hash=body=>createHash('sha256').update(body).digest('hex');
for(const f of inventory)await mk(join(source,f),'synthetic source landmark, not buildable code');
const p={};for(const [g,leaves] of Object.entries(macInputNames)){
  p[g]={};
  for(const f of leaves){
    const sample='synthetic inventory fixture – not any media: '+g+'/'+f;
    p[g][f]=hash(sample);await mk(join(inputs,g,f),sample);
  }
}
await mk(join(inputs,'inputs.local.json'),JSON.stringify(p));
const checks=[];
const run=async(where={})=>audit({source,inputs,fixture:true,...where});
let r=await run({inputs:undefined});
assert.equal(r.scope,'source-only');assert.equal(r.status,'source-layout-verified');assert.equal(r.buildRan,false);checks.push('source-only-never-build');
r=await run();
assert.equal(r.scope,'synthetic-fixture');assert.equal(r.status,'inventory-matches-pins');assert.equal(r.verified,27);assert.equal(r.hostRan,false);checks.push('27 independent synthetic matches');
for(const profile of ['native','han','guarded']){
 r=await run({profile});
 assert.equal(r.status,'blocked');assert.ok(r.issues.some(x=>x.id==='profile/'+profile));
 checks.push('explicit blocked recipe '+profile);
}
const pinPath=join(inputs,'assets/voice/asr/model.int8.onnx');
await mk(pinPath,'different artificial bytes');
r=await run();assert.ok(r.issues.some(x=>x.id==='assets/voice/asr/model.int8.onnx'&&x.issue==='checksum-mismatch'));checks.push('mismatch rejected');
await unlink(pinPath);
r=await run();assert.ok(r.issues.some(x=>x.id==='assets/voice/asr/model.int8.onnx'&&x.issue==='missing'));checks.push('missing rejected');
await symlink(join(inputs,'assets/voice/asr/tokens.txt'),pinPath);
r=await run();assert.ok(r.issues.some(x=>x.id==='assets/voice/asr/model.int8.onnx'&&x.issue==='symlink'));checks.push('symlink rejected');
delete p.headers['onnxruntime_c_api.h'];
p.renderer['unlisted-payload']='cannot add undeclared inputs';
await mk(join(inputs,'inputs.local.json'),JSON.stringify(p));
r=await run();assert.ok(r.issues.some(x=>x.id==='headers/onnxruntime_c_api.h'&&x.issue==='no-valid-pin'));assert.ok(r.issues.some(x=>x.id==='renderer'&&x.issue==='unknown-manifest-key'));checks.push('missing pin and extra path rejected');
assert.ok(!JSON.stringify(r).includes(temp));checks.push('no raw private paths emitted');
console.log(JSON.stringify({fixtureOnly:true,passed:checks.length,checks,syntheticFiles:27,realBuild:false,speech:false,host:false}));
