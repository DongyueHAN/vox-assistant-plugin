// Build independently callable local candidate trees from approved experiments.
// No writes to production working tree, no git commit or deployment.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,existsSync,readFileSync,writeFileSync,readdirSync,realpathSync,cpSync,copyFileSync} from 'node:fs';
import {resolve,dirname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const [t2,t3,...newTests]=process.argv.slice(2);
assert.ok(t2&&t3,'usage: node build-arms.mjs <T2 source snapshot> <T3 source snapshot> [additional test paths...]');
const pin='67c604e5b86d76e69fcbb085abb1e87bba013c1d';
const mem='packages/dsh-memory',search=mem+'/src/core/search.js',recall=mem+'/src/dsh/recall.js',tools=mem+'/src/dsh/tools.js';
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const expected={ [search]:'9725e99c9e6f4f71419dd28030b2311519074d3e40f3e447855193dbfd634305',[recall]:'7b286fd88d41edfa76c4536e9cecb3aa6f973f35b099e84d55888963d227df79' };
for(const [p,h] of Object.entries(expected))assert.equal(hash(join(repo,p)),h,'v2 working tree not as frozen');
const out=mkdtempSync(join(realpathSync(tmpdir()),'vox-t2t3-arms-'));
const archive=join(out,'baseline.tar');
const r=spawnSync('git',['archive','--format=tar','--output='+archive,pin,'package.json','packages','platforms','tests','contracts','scripts'],{cwd:repo,maxBuffer:128*1024*1024,encoding:'utf8'});
assert.equal(r.status,0,String(r.stderr));
const frozenV2=join(out,'v2');mkdirSync(frozenV2);
const tar=spawnSync('tar',['-xf',archive,'-C',frozenV2],{cwd:repo,encoding:'utf8'});assert.equal(tar.status,0,String(tar.stderr));
for(const p of [search,recall,mem+'/test/history-evidence-development.test.mjs',mem+'/test/history-evidence-safety.test.mjs'])copyFileSync(join(repo,p),join(frozenV2,p));
for(const pkg of ['packages/dsh-memory','packages/dsh-companion']){
 const source=realpathSync(join(repo,pkg,'node_modules','zod')),version=JSON.parse(readFileSync(join(source,'package.json'),'utf8')).version;
 assert.equal(version,JSON.parse(readFileSync(join(frozenV2,pkg,'package.json'),'utf8')).dependencies.zod);
 mkdirSync(join(frozenV2,pkg,'node_modules'));cpSync(source,join(frozenV2,pkg,'node_modules/zod'),{recursive:true});
}
function files(root,dir){
 return readdirSync(join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(e=>e.isDirectory()?files(root,dir+'/'+e.name):e.isFile()?[dir+'/'+e.name]:[]);
}
function verifySourceSnapshot(src,allowed){
 const actual=files(src,mem+'/src'),frozen=files(frozenV2,mem+'/src');assert.deepEqual(actual,frozen,'candidate adds/removes production files');
 const changed=actual.filter(p=>hash(join(src,p))!==hash(join(frozenV2,p)));assert.ok(changed.every(p=>allowed.includes(p)),'unapproved candidate production changes');
 return changed;
}
const changesT2=verifySourceSnapshot(resolve(t2),[search]),changesT3=verifySourceSnapshot(resolve(t3),[recall,tools]);
assert.ok(changesT2.length||changesT3.length,'no candidate changes');
const testPaths=newTests.map(p=>resolve(p));
for(const test of testPaths)assert.match(test.replaceAll('\\','/'),/\/[^/]+\.test\.mjs$/u);
const dirs={v2:frozenV2},manifest={pin,versions:{},changesT2,changesT3,source:'unmodified worktree v2 and narrowly approved candidate source files'};
for(const [arm,changes] of Object.entries({t2:changesT2.map(p=>[t2,p]),t3:changesT3.map(p=>[t3,p]),combined:[...changesT2.map(p=>[t2,p]),...changesT3.map(p=>[t3,p])]})){
 const d=join(out,arm);cpSync(frozenV2,d,{recursive:true});dirs[arm]=d;
 for(const [src,p] of changes)copyFileSync(join(src,p),join(d,p));
 // Tests of newly approved cases may expect the combined arm; they are kept
 // separate from the v2 control and applied to combined only.
 if(arm==='combined')for(const test of testPaths){
  const dest=join(d,mem,'test',test.split(/[\\/]/u).at(-1));assert.ok(!existsSync(dest));copyFileSync(test,dest);
 }
}
for(const [arm,d] of Object.entries(dirs)){
 const sourceHashes=Object.fromEntries(files(d,mem+'/src').map(p=>[p,hash(join(d,p))]));
 manifest.versions[arm]={directory:d,sourceHashes,fingerprint:createHash('sha256').update(JSON.stringify(sourceHashes)).digest('hex'),searchSha256:sourceHashes[search],recallSha256:sourceHashes[recall],toolsSha256:sourceHashes[tools]};
}
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({out,dirs,changesT2,changesT3,manifest:join(out,'manifest.json')}));