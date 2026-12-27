// Prepare reproducible source snapshots from local commits (no checkout,
// network, installation, account or model operation).
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,cpSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,dirname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const refs={baseline:'67c604e5b86d76e69fcbb085abb1e87bba013c1d',v2:'9cb7f11ba427d9ff14250f242387fe49c0bc4041',candidate:process.argv[2]??'HEAD'};
const expected={v2:'9a3a132f08430815a0bf176b35370e1f432342b007b524c8a8689eee54392710',candidate:'f627cec1b338d0fee0ae104e27e53dddbb5d49596b6416c08ea63e0cff04caad'};
const h=x=>createHash('sha256').update(x).digest('hex');
const norm=f=>readFileSync(f,'utf8').replace(/^\uFEFF/u,'').replace(/\r\n/g,'\n');
function run(command,args){const r=spawnSync(command,args,{cwd:repo,encoding:'utf8',maxBuffer:4*1024*1024,windowsHide:true});if(r.status!==0)throw Error(command+' '+args[0]+' failed: '+String(r.stderr));return r.stdout}
function fingerprint(root){const pkg=join(root,'packages/dsh-memory'),hashes={};function walk(d){for(const e of readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const f=join(d,e.name);if(e.isDirectory())walk(f);else if(e.isFile()&&/\.(?:m?js|json)$/.test(e.name))hashes[relative(pkg,f).replaceAll('\\','/')]=h(Buffer.from(norm(f)))}}walk(join(pkg,'src'));hashes['package.json']=h(Buffer.from(norm(join(pkg,'package.json'))));return h(JSON.stringify(hashes))}
const out=mkdtempSync(join(realpathSync(tmpdir()),'vox-committed-arms-')),arms={};
for(const [arm,ref] of Object.entries(refs)){
 const commit=run('git',['rev-parse','--verify',ref+'^{commit}']).trim();assert.match(commit,/^[0-9a-f]{40}$/u);
 const tree=join(out,arm),tar=join(out,arm+'.tar');mkdirSync(tree);
 run('git',['archive','--format=tar','--output='+tar,commit,'package.json','packages','platforms','tests','contracts','scripts']);run('tar',['-xf',tar,'-C',tree]);
 const fp=fingerprint(tree);if(expected[arm])assert.equal(fp,expected[arm],'frozen source mismatch for '+arm);
 for(const p of ['packages/dsh-memory','packages/dsh-companion']){
  const pkg=JSON.parse(readFileSync(join(tree,p,'package.json'),'utf8')),src=realpathSync(join(repo,p,'node_modules/zod'));assert.equal(JSON.parse(readFileSync(join(src,'package.json'),'utf8')).version,pkg.dependencies.zod);
  mkdirSync(join(tree,p,'node_modules'));cpSync(src,join(tree,p,'node_modules/zod'),{recursive:true});
 }
 arms[arm]={commit,directory:tree,normalizedSourceFingerprint:fp};
}
writeFileSync(join(out,'manifest.json'),JSON.stringify({scope:'Local Git archives and already-installed locked dependency only; no network or account access.',arms},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output:out,arms},null,2));