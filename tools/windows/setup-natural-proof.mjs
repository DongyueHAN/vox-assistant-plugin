// SPDX-License-Identifier: GPL-3.0-only
// Opt-in integration proof. Explicit new root, explicit cache; no DSH, mic,
// speaker, native session, credentials or global package installation.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile,lstat} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {directPath} from './setup-core.mjs';
import {pins,provisionPython,checkPython,provisionNatural,checkNatural,provisionDesktop,checkDesktop,provisionArt,checkArt} from './setup-natural.mjs';
const [rootArg,cacheArg,...flags]=process.argv.slice(2);
if(!rootArg||!cacheArg||!isAbsolute(rootArg)||!isAbsolute(cacheArg)||flags.some(x=>!['--online','--shared-art'].includes(x)))throw Error('Usage: node tools/windows/setup-natural-proof.mjs <new absolute resource root> <absolute dedicated cache> [--online] [--shared-art]');
const root=directPath(rootArg), cache=directPath(cacheArg);
assert.notEqual(root,cache);
await mkdir(root,{recursive:false}); // must be freshly absent
const opts={root,cache,offline:!flags.includes('--online')};
const receipt=[];
function pass(name,details){receipt.push({name,passed:true,details});console.log(JSON.stringify(receipt.at(-1)))}
for(const [install,check] of [[provisionPython,checkPython],[provisionNatural,checkNatural],[provisionDesktop,checkDesktop],...(flags.includes('--shared-art')?[[provisionArt,checkArt]]:[])]){
 const a=await install(opts);assert.deepEqual(await check(opts),a);
 pass(install.name,{ready:true});pass(check.name,{verifiedTree:true});
 assert.deepEqual(await install(opts),a);pass(install.name+' idempotent',{ready:true});
}
// Deliberately damage one file in the explicitly new bare-python fixture only.
const py=await checkPython(opts), license=join(resolve(py.python,'..'),'LICENSE.txt');
const original=await readFile(license,'utf8');await writeFile(license,'synthetic damage marker');
await assert.rejects(checkPython(opts),/differs/u);
await assert.rejects(provisionPython(opts),/differs/u);
pass('damaged assembly blocked', {});
assert.deepEqual(await provisionPython({...opts,repair:true}),py);
assert.equal(await readFile(license,'utf8'),original);
const preserved=(await readdir(root)).filter(n=>n.startsWith('python-3.13.17.preserved-'));
assert.equal(preserved.length,1);
assert.equal(await readFile(join(root,preserved[0],'Scripts','LICENSE.txt'),'utf8'),'synthetic damage marker');
pass('repair restores verified bytes, retains preexisting damaged owner directory',{preservedCount:preserved.length});
console.log(JSON.stringify({passed:receipt.length,pinnedSources:1+pins.wheels.length+pins.models.length+1+(flags.includes('--shared-art')?pins.art.length:0),receipt},null,2));
