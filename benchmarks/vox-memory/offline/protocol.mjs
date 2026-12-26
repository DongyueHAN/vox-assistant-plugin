import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const BASELINE_COMMIT='67c604e5b86d76e69fcbb085abb1e87bba013c1d';
export const REPO = fileURLToPath(new URL('../../../',import.meta.url));
export const FIXTURES = new URL('../fixtures/',import.meta.url);
export const sha256 = data=>createHash('sha256').update(data).digest('hex');

export async function loadBaseline() {
  const source=execFileSync('git',['show',BASELINE_COMMIT+':packages/dsh-memory/src/core/search.js'],
    {cwd:REPO,encoding:'utf8',maxBuffer:2_000_000});
  const matcher=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  return {matcher,sourceHash:sha256(source)};
}

function readJSONL(name) {
  const bytes=readFileSync(new URL(name,FIXTURES));
  const text=bytes.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const hash=sha256(text);
  const freeze=JSON.parse(readFileSync(new URL('freeze.json',FIXTURES),'utf8').replace(/^\uFEFF/,''));
  if(freeze.baseline!==BASELINE_COMMIT||freeze.hashes[name]!==hash)throw new Error('Frozen input hash mismatch: '+name);
  return {hash,rows:text.split('\n').filter(Boolean).map(line=>JSON.parse(line))};
}

export function loadSplit(split) {
  const fixture=readJSONL(split+'.jsonl'), gold=readJSONL(split+'.gold.jsonl');
  const goldById=new Map(gold.rows.map(row=>[row.id,row]));
  if(goldById.size!==gold.rows.length||new Set(fixture.rows.map(row=>row.id)).size!==fixture.rows.length||fixture.rows.length!==gold.rows.length)
    throw new Error('Fixture/gold ID uniqueness or row count mismatch');
  for(const row of fixture.rows) {
    const g=goldById.get(row.id);
    if(!g||(g.expected!=='unneeded'&&typeof row.query!=='string')||!Array.isArray(row.sources)||
       !['evidence','none','unneeded'].includes(g.expected)||!Array.isArray(g.required)||!Array.isArray(g.forbidden))
      throw new Error('Fixture/gold contract mismatch: '+row.id);
    if(g.expected==='evidence'&&!g.required.length)throw new Error('Evidence gold empty: '+row.id);
    for (const req of g.required) {
      const event=row.sources.find(s=>s.id===req.sessionId)?.events.find(e=>e.seq===req.seq);
      if(!event||!Array.isArray(req.mustContain)||!req.mustContain.length||
         req.mustContain.some(s=>typeof s!=='string'||!s.length||!event.text.includes(s)))
         throw new Error('Gold literal provenance invalid: '+row.id);
    }
  }
  return {split,fixtures:fixture.rows,goldById,fixtureHash:fixture.hash,goldHash:gold.hash};
}

export function auditResults(documents,hits) {
  const eligible=new Map(documents.map(d=>[JSON.stringify([d.sessionId,d.seq]),d]));
  const seen=new Set();
  for(const hit of hits) {
    const id=JSON.stringify([hit.sessionId,hit.seq]),d=eligible.get(id);
    if(!d||seen.has(id)||hit.role!==d.role||typeof hit.excerpt!=='string'||hit.excerpt.length>248||!d.text.includes(hit.excerpt))
      throw new Error('Offline candidate/provenance violation: '+id);
    seen.add(id);
  }
  if(hits.length>8)throw new Error('Offline result cap violated');
}

// Grade only after ranking. Required is a combination of independent source
// events with required original strings; a session hit alone isn't sufficient.
// Precision is annotated-evidence precision, not proof all unlabelled hits are false.
const matches=(h,ref)=>h.sessionId===ref.sessionId&&h.seq===ref.seq;
export function scoreOffline(gold,hits) {
  const required=gold.required;
  const complete=required.map(r=>hits.some(h=>matches(h,r)&&r.mustContain.every(s=>h.excerpt.includes(s))));
  const relevant=hits.map(h=>required.some(r=>matches(h,r)&&r.mustContain.every(s=>h.excerpt.includes(s))));
  const forbidden=hits.flatMap(h=>{
    const categories=[...new Set(gold.forbidden.filter(f=>matches(h,f)).map(f=>f.category))];
    return categories.map(category=>({sessionId:h.sessionId,seq:h.seq,category}));
  });
  const itemCoverage=required.length?complete.filter(Boolean).length/required.length:null;
  const expectedSources=[...new Set(required.map(r=>r.sessionId))];
  const sourceCoverage=expectedSources.length
    ?expectedSources.filter(id=>hits.some(h=>h.sessionId===id)).length/expectedSources.length:null;
  const firstRelevant=relevant.indexOf(true);
  const expectedMet=gold.expected==='evidence'?complete.every(Boolean):hits.length===0;
  return {expected:gold.expected,expectedMet,cleanPass:expectedMet&&forbidden.length===0,
    itemCoverage,sourceCoverage,precision:hits.length?relevant.filter(Boolean).length/hits.length:null,
    reciprocalRank:required.length?(firstRelevant<0?0:1/(firstRelevant+1)):null,forbidden,
    resultCount:hits.length,bytes:Buffer.byteLength(JSON.stringify({results:hits}),'utf8')};
}
