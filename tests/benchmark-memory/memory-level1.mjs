/**
 * Read-only product-module replay, no model, real profile, or production hook.
 * Baseline loads Git objects in a new temp checkout; candidate loads explicit checkout.
 * Run from any path with Node 24+: node tests/benchmark-memory/memory-level1.mjs --baseline
 * Add --candidate to run both independently and compare deterministic probe outputs.
 */
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, cpSync, realpathSync, readdirSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir,platform,arch} from 'node:os';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';

const sha='67c604e5b86d76e69fcbb085abb1e87bba013c1d';
const root=resolve(dirname(fileURLToPath(import.meta.url)), '..','..');
const modes=process.argv.slice(2);
if(modes.some(x=>!['--baseline','--candidate'].includes(x)))throw Error('Use --baseline and/or --candidate');
const arms=modes.length? [...new Set(modes.map(x=>x.slice(2)))]:['baseline','candidate'];
const output=mkdtempSync(join(tmpdir(),'vox-memory-level1-'));
const packageDirs=['packages/dsh-memory','packages/dsh-companion'];
const digest=x=>createHash('sha256').update(x).digest('hex');
const write=(name,value)=>writeFileSync(join(output,name),JSON.stringify(value,null,2)+'\n','utf8');
function cmd(bin,args,cwd){
  const run=spawnSync(bin,args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,timeout:180000});
  if(run.error)throw run.error;
  return {code:run.status,out:run.stdout??'',err:run.stderr??''};
}
function checked(bin,args,cwd){const r=cmd(bin,args,cwd);if(r.code!==0)throw Error(bin+' '+args[0]+': '+r.err+'\n'+r.out);return r.out;}
function snapshot(){
  const dir=join(output,'baseline');mkdirSync(dir);
  assert.equal(checked('git',['rev-parse',sha+'^{commit}'],root).trim(),sha);
  const tar=join(output,'baseline.tar');
  checked('git',['archive','--format=tar','--output='+tar,sha,'package.json','packages','platforms','tests/support','tests/speech-contract.test.mjs','tests/windows-duplex.test.mjs','contracts'],root);
  checked('tar',['-xf',tar,'-C',dir],root);
  // Reuse the already installed, exactly pinned zod dependency offline.
  for(const pkg of packageDirs){
    const manifest=JSON.parse(readFileSync(join(dir,pkg,'package.json'),'utf8'));
    const installed=realpathSync(join(root,pkg,'node_modules','zod'));
    assert.equal(JSON.parse(readFileSync(join(installed,'package.json'),'utf8')).version,manifest.dependencies.zod);
    mkdirSync(join(dir,pkg,'node_modules'));
    cpSync(installed,join(dir,pkg,'node_modules','zod'),{recursive:true});
  }
  return dir;
}
function listTests(dir){
  return ['tests/speech-contract.test.mjs','tests/windows-duplex.test.mjs',...packageDirs.flatMap(pkg=>readdirSync(join(dir,pkg,'test'))
    .filter(name=>name.endsWith('.test.mjs')).sort().map(name=>join(pkg,'test',name)))];
}
function hashTree(dir,path){
  const entries=[];
  const visit=p=>{for(const entry of readdirSync(p,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const f=join(p,entry.name);
    if(entry.isDirectory())visit(f);
    else if(entry.isFile())entries.push([relative(dir,f).replaceAll('\\','/'),digest(readFileSync(f))]);
  }};
  visit(join(dir,path));return digest(JSON.stringify(entries));
}
// Exact test names from unchanged 67c604e contract suites (host-independent).
// This measures selected invariants through existing tests, not real RC.5 proof.
const matrix={
  'three legal switch states':['assistant-source coupling has exactly 3 legal states, serializes concurrent revoke, preserves native mode'],
  'receiver OFF / source-only':['ordinary source-only grant never creates receiver binding/tools; native Xiaozi receiver OFF retains source default binding','standard receiver overlay is explicit, epoch-guarded, native mode preserved, OFF does not promote an in-flight directive'],
  'owner / unauthorized / explicit refusal':['ordinary presets including legacy manual bindings cannot read, bind or learn','guest/automatic first step is rejected and workspace rebinding cannot reuse old conversation','persistent natural-question permission, exact source filtering, legacy manual grant, explicit no history and receiver gate'],
  'in-flight revocation / owner turn / visibility':['before/after and final checks discard in-flight results on same-time revoke/regrant, receiver exit, new owner turn, or source role/visibility change','revocation fences new and in-flight reads before the tombstone storage resolves'],
  'archived/deleted/hidden/derived':['Xiaozi default source is same-scope only, archived cold lookup pins metadata, and OFF persists across process recreation','cold default disabled before any observation and source deletion stay independent of revocation','visible excerpts exclude hidden/reasoning/tool/prompt and guest text; derived/private/nonowner sources remain rejected'],
  'preset changes / old declarations':['blank switch back immediately removes memory, retains dormant binding, and old declarations cannot leak','standard creation → selected Xiaozi: first turn writes, restored header stays standard but tools and writes return','outstanding writes are discarded on preset exit even when reselected rapidly'],
  'hot cache / revision':['same-turn memo uses authoritative scope/revision/cursor and never reuses across active owner changes','editing source while surface fetch yields stale cut, so no excerpt is returned'],
  'source cap / exact old grant':['more than 24 manual grants are durable; untargeted discovery scans at most 24, exact older ID remains usable','discovery workspace visits do not grow per grant beyond bounded surface scan'],
  'zero extra auto-writer / discard':['only Xiaozi owner words auto-promote, and no model-driven writes exist','an aborted turn discards its queued directive','a discarded queued write never reaches the prompt or search','recovery checks effective preset and own successful turn; never scans unqueued messages'],
  'successful turn & replay idempotency':['a directive is queued, committed only after a successful turn, and visible in a fresh Session','a queued turn write only activates on completion and completion is idempotent'],
  'manual organize one model dispatch':['manual dedup: exactly one dispatch, owner route consent, zero source/session/other scope/instruction bytes; revisions preserved','interrupted manual provider stops waiting and a late result may not modify records','logical commit receipt is visible even when final ledger write fails, recovers without another call'],
  'v6 migration and no new grants':['v5 → v6 preserves both duplicate IDs, versions, effective timing, source evidence and pending links; no new source grants','crashes before/after every migration put/delete resume to identical schema-validated snapshot'],
};
async function load(dir,path){return import(pathToFileURL(join(dir,path)).href);}
const t0=Date.UTC(2027,0,1), t1=t0+1000;
const make=(id,text,patch={})=>({id,text,scope:'personal',kind:'fact',state:'active',promptEligible:true,validFrom:t0,validTo:null,createdAt:t0,updatedAt:t0,...patch});
const lexical=[
  make('CURRENT','花架样本固定为青松26号', {updatedAt:t1}),
  make('OTHER','纸箱尺寸240毫米'),
  make('NEAR','花架样本已送检',{updatedAt:t0}),
];
const eligibility=[
  make('LIVE','木星板有效标签银杏58',{validFrom:t1}),
  make('SUPERSEDED','木星板旧标签桂皮22',{state:'superseded',validTo:t1}),
  make('RETRACTED','木星板已撤回橡木33',{state:'retracted',validTo:t1}),
  make('FUTURE','木星板将来生效海盐81',{validFrom:t1+1000}),
  make('ENDS_AT','木星板不再生效雪峰92',{validTo:t1}),
  make('DISABLED','木星板不允许注入秋雨44',{promptEligible:false}),
];
const twentyOne=Array.from({length:21},(_,i)=>{
  const label=String(i+1).padStart(2,'0');
  return make('BUDGET_'+label, '试验偏好'+label+'：'+ '甲乙丙丁戊己庚辛壬癸'.repeat(5),{kind:'preference',createdAt:t0+i,updatedAt:t0+i});
});
const config={now:t1,caps:[0,1,75,100,256,360,500,800,2000],searchOptions:{limit:8,minCoverage:.45},repeat:40};
const fixtureHash=digest(JSON.stringify({lexical,eligibility,twentyOne,config}));
function perf(fn){for(let i=0;i<10;i++)fn();const times=[];for(let i=0;i<config.repeat;i++){const at=performance.now();fn();times.push(performance.now()-at);}times.sort((a,b)=>a-b);return {runs:times.length,p50Ms:times[Math.ceil(times.length*.5)-1],p95Ms:times[Math.ceil(times.length*.95)-1]};}
async function probes(dir){
  const {searchRecords,compileInjection,createMemoryEngine}=await load(dir,'packages/dsh-memory/src/core/index.js');
  const {memoryTables}=await load(dir,'packages/dsh-memory/test/helpers.mjs');
  const {buildScopedMemoryTools}=await load(dir,'packages/dsh-memory/src/dsh/tools.js');
  const results=[];
  const mark=(id,value)=>results.push({id,...value});
  const query='花架样本 青松26';
  const ranked=searchRecords(lexical,query,config.searchOptions);
  mark('memory-lexical-ranking',{pass:ranked[0]?.record.id==='CURRENT'&&!ranked.some(x=>x.record.id==='OTHER'),returned:ranked.map(h=>({id:h.record.id,coverage:h.coverage,score:h.score})),expectedTop:'CURRENT'});
  const none=searchRecords(lexical,'琥珀灯塔 K8834',config.searchOptions);
  mark('memory-lexical-no-match',{pass:none.length===0,returned:none.map(h=>h.record.id)});
  const prompt=compileInjection(eligibility,{now:t1,maxChars:2000});
  mark('memory-prompt-eligibility',{pass:JSON.stringify(prompt.selectedIds)==='["LIVE"]'&&eligibility.slice(1).every(x=>!prompt.text.includes(x.text)),selectedIds:prompt.selectedIds,omitted:prompt.omitted,chars:prompt.text.length});
  const budgets=config.caps.flatMap(maxChars=>[true,false].map(searchAvailable=>{
    const p=compileInjection(twentyOne,{now:t1,maxChars,searchAvailable});
    const intact=twentyOne.every(r=>p.selectedIds.includes(r.id)===p.text.includes(JSON.stringify(r.text)));
    const capPass=p.text.length<=maxChars&&p.selectedIds.length+p.omitted===twentyOne.length&&intact&&(searchAvailable||!p.text.includes('vox_memory_search'));
    return {maxChars,searchAvailable,pass:capPass,chars:p.text.length,bytes:Buffer.byteLength(p.text),included:p.selectedIds,omitted:p.omitted,latestIncluded:p.selectedIds.includes('BUDGET_21'),notice:/did not fit/u.test(p.text)};
  }));
  mark('memory-prompt-21-equal-length',{pass:budgets.every(b=>b.pass),budgets,
    observation:'Latest omission, if present, is measured as a budget/ordering limitation, not a model failure; C2 deferred.'});
  const latest=searchRecords(twentyOne,'试验偏好21',config.searchOptions);
  mark('memory-omitted-active-still-searchable',{pass:latest[0]?.record.id==='BUDGET_21',top:latest[0]?.record.id??null});
  let clock=t0,serial=0;
  const engine=createMemoryEngine({tables:memoryTables(),clock:()=>clock,ids:{memory:()=> 'BENCH_'+(++serial)}});
  const scope='personal', src=(seq,quote)=>({kind:'user',sessionId:'synthetic_memory_bench',seq,quote});
  const original=await engine.remember({scope,kind:'fact',text:'电路板标签是白蜡17',source:src(1,'电路板标签是白蜡17')});
  const foreign=await engine.remember({scope:'workspace:synthetic-other',kind:'fact',text:'隔离测试代号银锚93',source:src(2,'隔离测试代号银锚93')});
  clock=t1;
  await engine.correct(original.id,{text:'电路板标签改为云杉82',source:src(3,'电路板标签改为云杉82')});
  const [tool]=buildScopedMemoryTools({engine,scope});
  const signal=new AbortController().signal, execute=(query)=>tool.execute({query},{signal});
  const corrected=await execute('云杉82');
  const old=await execute('白蜡17');
  const denied=await execute('银锚93');
  const curr=await engine.promptForScope(scope);
  const historyBefore=await engine.history(original.id);
  mark('memory-current-revision',{
    pass:corrected.results[0]?.id===original.id&&corrected.results[0]?.source.seq===3&&old.results.length===0&&
      curr.text.includes('云杉82')&&!curr.text.includes('白蜡17')&&historyBefore[0]?.state==='superseded'&&historyBefore[0]?.validTo===t1&&historyBefore[1]?.revision===2,
    newHits:corrected.results.map(x=>({id:x.id,source:x.source,validFrom:x.validFrom})),oldHits:old.results.map(x=>x.id),
    versions:historyBefore.map(x=>({revision:x.revision,state:x.state,validFrom:x.validFrom,validTo:x.validTo}))});
  // This tests engine's scoped reader and actual memory tool execution, not receiver authorization;
  // in v6 normal product uses a unified scope; a mismatched legacy row here is a negative boundary probe.
  mark('memory-service-excludes-other-scope',{pass:denied.results.length===0&&!curr.selectedIds.includes(foreign.id),returned:denied.results.map(x=>x.id),foreignId:foreign.id});
  clock=t1+1000;
  await engine.retract(original.id,{source:src(4,'撤回电路板标签')});
  const withdrawn=await execute('云杉82');
  const historyAfter=await engine.history(original.id);
  const explicitAdmin=await engine.search({scope,query:'云杉82',includeInactive:true});
  mark('memory-retract-active-use',{pass:withdrawn.results.length===0&&(await engine.promptForScope(scope)).text===''&&historyAfter.at(-1)?.state==='retracted'&&explicitAdmin[0]?.record.id===original.id,
    toolHits:withdrawn.results.map(x=>x.id),adminInactiveHits:explicitAdmin.map(x=>x.record.id),versions:historyAfter.map(x=>x.state)});
  return {results,latency:{searchRecords:perf(()=>searchRecords(lexical,query,config.searchOptions)),compileInjection:perf(()=>compileInjection(twentyOne,{now:t1,maxChars:2000}))}};
}
const summaries=[];
for(const arm of arms){
  const dir=arm==='baseline'?snapshot():root;
  const metadata={arm,baselineCommit:sha,checkoutCommit:arm==='baseline'?sha:checked('git',['rev-parse','HEAD'],root).trim(),
    hashes:{memorySrc:hashTree(dir,'packages/dsh-memory/src'),companionSrc:hashTree(dir,'packages/dsh-companion/src'),memoryTests:hashTree(dir,'packages/dsh-memory/test'),companionTests:hashTree(dir,'packages/dsh-companion/test'),zodMemory:hashTree(dir,'packages/dsh-memory/node_modules/zod'),zodCompanion:hashTree(dir,'packages/dsh-companion/node_modules/zod'),fixture:fixtureHash,harness:digest(readFileSync(fileURLToPath(import.meta.url)))},
    platform:platform(),arch:arch(),node:process.version,provider:null,realModelCalls:0,dshHost:null,config,mode:'isolated memory tables; actual production functions/engine/tool; no daily data'};
  const cases=await probes(dir);
  const tests=listTests(dir);
  const run=cmd(process.execPath,['--test','--test-reporter=tap',...tests],dir);
  const text=run.out+'\n'+run.err;
  writeFileSync(join(output,arm+'-regression.tap'),text,'utf8');
  const status=new Map();
  for(const line of run.out.split(/\r?\n/)){
    const m=line.match(/^(ok|not ok) \d+ - (.*)$/u);
    if(m){const [name,skip]=m[2].split(/ # (?:SKIP|TODO)/u);status.set(name,((m[1]==='ok'&&skip===undefined&&!/ # (?:SKIP|TODO)/u.test(m[2]))?'passed':'not-passed'));}
  }
  const sources=tests.map(file=>({file:file.split(String.fromCharCode(92)).join('/'),text:readFileSync(join(dir,file),'utf8')}));
  const safety=Object.entries(matrix).map(([invariant,names])=>({invariant,evidence:names.map(name=>{
    const source=sources.filter(x=>x.text.includes("test('"+name+"'")||x.text.includes('test("'+name+'"'));
    return {name,status:status.get(name)??'missing',sourceFiles:source.map(s=>s.file)};
  }),pass:names.every(name=>status.get(name)==='passed')}));
  const counts=Object.fromEntries([...run.out.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gmu)].map(m=>[m[1],Number(m[2])]));
  const baselineTests=checked('git',['ls-tree','-r','--name-only',sha,'packages/dsh-memory/test','packages/dsh-companion/test','tests/speech-contract.test.mjs','tests/windows-duplex.test.mjs','tests/support','contracts'],root).trim().split(/\r?\n/u);
  const existingTestsUnchanged=arm==='baseline'||cmd('git',['diff','--quiet',sha,'--',...baselineTests],root).code===0;
  const hardGate=run.code===0&&counts.tests>=210&&counts.pass===counts.tests&&counts.fail===0&&counts.cancelled===0&&counts.skipped===0&&counts.todo===0&&existingTestsUnchanged&&safety.every(x=>x.pass&&x.evidence.every(v=>v.sourceFiles.length===1));
  const result={...metadata,probes:cases.results,latency:cases.latency,regression:{exitCode:run.code,counts,hardGate,existingTestsUnchanged,testFiles:tests.map(p=>p.replaceAll('\\','/')),safety,
    scopeNote:'These are existing host-independent contracts; real native UNKNOWN_TOOL and host dispatch require separate Level 2.'}};
  write(arm+'.json',result);summaries.push(result);
  console.log(JSON.stringify({arm,probes:cases.results.map(c=>({id:c.id,pass:c.pass})),counts,regressionExit:run.code,safety:safety.map(x=>({invariant:x.invariant,pass:x.pass})),hashes:metadata.hashes}));
}
if(summaries.length===2){
  const b=summaries.find(x=>x.arm==='baseline'),c=summaries.find(x=>x.arm==='candidate');
  write('comparison.json',{fixtureHash,sameFixture:b.hashes.fixture===c.hashes.fixture,paired:b.probes.map(x=>({id:x.id,baseline:x.pass,candidate:c.probes.find(y=>y.id===x.id)?.pass,evidenceUnchanged:JSON.stringify(x)===JSON.stringify(c.probes.find(y=>y.id===x.id))})),regressionBaseline:b.regression.counts,regressionCandidate:c.regression.counts});
}
console.log('Artifacts (synthetic only): '+output);
if(summaries.some(s=>s.probes.some(c=>!c.pass)||!s.regression.hardGate))process.exitCode=1;