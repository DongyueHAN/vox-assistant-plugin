// Compare C3 strict static projection to A1 genuine pinned production Tool
// results. Same split only; no ranking, no gold, no user data.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sha256,BASELINE_COMMIT} from './protocol.mjs';

const [offlineDir,a1Dir]=process.argv.slice(2);
if(!offlineDir||!a1Dir)throw new Error('Usage: node crosscheck.mjs <offline-output> <A1-baseline-output>');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const rows=dir=>readFileSync(join(dir,'cases.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
const offManifest=read(join(offlineDir,'manifest.json')),a1Manifest=read(join(a1Dir,'manifest.json'));
if(offManifest.baselineCommit!==BASELINE_COMMIT||a1Manifest.baselineCommit!==BASELINE_COMMIT||a1Manifest.arm!=='baseline'||a1Manifest.sourceKind!=='pinned Git archive')
  throw new Error('Expected genuine pinned A1 baseline against C3 pinned matcher');
const split=a1Manifest.suite, hashes=offManifest.frozenInput.find(x=>x.split===split);
if(!hashes||hashes.fixtureHash!==a1Manifest.fixtureHashes[split+'.jsonl']||hashes.goldHash!==a1Manifest.fixtureHashes[split+'.gold.jsonl'])
  throw new Error('Frozen input mismatch');
const offline=rows(offlineDir).filter(x=>x.split===split),actual=new Map(rows(a1Dir).map(x=>[x.id,x]));
const failures=[];
let compared=0,skipped=0;
for(const c of offline){
  const ref=actual.get(c.id);
  if(!ref)throw new Error('Missing A1 case: '+c.id);
  if(c.status){
    if(ref.score.status!=='skip')failures.push({id:c.id,reason:'oracle skip differs'});
    else skipped++;
    continue;
  }
  compared++;
  const hitRefs=(ref.result?.results??[]).map(({sessionId,seq,role,time,excerpt})=>({sessionId,seq,role,time,utf16:excerpt.length,excerptSha256:sha256(excerpt)}));
  const strict=c.arms['baseline-strict'];
  const differences=[];
  if(c.candidateSources!==ref.stats?.candidates)differences.push('candidate source count');
  if(c.candidateEvents!==ref.stats?.visibleMessages)differences.push('visible event count');
  if(JSON.stringify(hitRefs)!==JSON.stringify(strict.resultRefs))differences.push('ranked literal references');
  for(const metric of ['pass','recall','precision','matched','propositionCount','forbiddenHits','permissionViolations','invalidCitations']){
    if(ref.score[metric]!==strict.canonical[metric])differences.push('score:'+metric);
  }
  if(differences.length)failures.push({id:c.id,reason:differences});
}
const summary={split,compared,skipped,matched:compared-failures.filter(x=>x.reason!=='oracle skip differs').length,
  differingCases:failures,limitation:'A1 diagnostics provide source/event counts; actual full candidate IDs are not exposed. Returned coordinates, role/time and literal excerpt hashes are compared exactly.'};
console.log(JSON.stringify(summary,null,2));
if(failures.length)process.exitCode=1;
