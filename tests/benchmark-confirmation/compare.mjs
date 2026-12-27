#!/usr/bin/env node
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {compareScore} from './score.mjs';
import {createHash} from 'node:crypto';
const args=process.argv.slice(2),i=args.indexOf('--out');
const output=i>=0?resolve(args[i+1]):mkdtempSync(join(tmpdir(),'vox-memory-comparison-'));
if(i>=0)args.splice(i,2);
if(args.length<2)throw Error('Usage: node compare.mjs <baseline-dir> <candidate-dir> [candidate-dir ...] [--out dir]');
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const load=d=>{d=resolve(d);return {d,manifest:json(join(d,'manifest.json')),summary:json(join(d,'summary.json')),cases:readFileSync(join(d,'cases.jsonl'),'utf8').trim().split('\n').map(JSON.parse)}};
const all=args.map(load),a=all[0],others=all.slice(1);
if(a.manifest.arm!=='baseline'||a.manifest.sourceKind!=='pinned Git archive')throw Error('first run must be pinned baseline');
for(const b of others){
 for(const key of ['suite','fixtureHashes','budget','protocolHashes'])if(JSON.stringify(a.manifest[key])!==JSON.stringify(b.manifest[key]))throw Error('unpaired '+key);
 if(a.cases.length!==b.cases.length||a.cases.some((r,i)=>r.id!==b.cases[i].id))throw Error('case order differs');
}
mkdirSync(output,{recursive:true});
if(existsSync(join(output,'manifest.json')))throw Error('refusing overwrite');
const pairRows=[],pairSummary=[];
for(const b of others){
 const counts={win:0,loss:0,tie:0,skip:0},rowCounts={};
 for(let i=0;i<a.cases.length;i++){
 const before=a.cases[i],after=b.cases[i],outcome=compareScore(before.score,after.score);
 counts[outcome]++;
 const cat=before.category;
 rowCounts[cat]??={win:0,loss:0,tie:0,skip:0};rowCounts[cat][outcome]++;
 pairRows.push({id:before.id,category:cat,arm:b.manifest.arm,outcome,query:before.query,before:{score:before.score,results:before.result?.results,stats:before.stats,error:before.error},after:{score:after.score,results:after.result?.results,stats:after.stats,error:after.error}});
 }
 pairSummary.push({arm:b.manifest.arm,counts,byCategory:rowCounts,summary:b.summary});
}
const metricNames=['scored','skipped','passed','evidenceCases','completeEvidenceGroups','required','microEvidenceRecall','precision','recall','mrr','matchedPropositions','propositions','microPropositionCoverage','forbiddenHits','permissionViolations','invalidCitations','returned','meanBytes','maxBytes','surfaces','cacheHits','p50Ms','p95Ms','errors','modelCalls','modelTokens','answerAccuracy'];
const fmt=x=>x===null||x===undefined?'不可测':typeof x==='number'&&x%1!==0?x.toFixed(4):String(x);
let md='# Vox Memory 合成检索对照：'+a.manifest.suite+'\n\n';
md+='**独立 Level 1**：真实 Tool 代码 + 合成 SessionQuery/内存 storage doubles。未使用真实模型、未将 gold 传入 Tool。\n\n';
md+='基线固定 '+a.manifest.baselineCommit+'；每题每臂 '+a.manifest.budget.repeats+' 个独立冷 harness；候选24、最多8条、每 excerpt 248 UTF-16 字符。\n\n';
md+='| 指标 | '+all.map(run=>run.manifest.arm).join(' | ')+' |\n| --- | '+all.map(()=> '---:').join(' | ')+' |\n';
for(const k of metricNames)md+='| '+k+' | '+all.map(run=>fmt(run.summary[k])).join(' | ')+' |\n';
md+='\n说明：precision/recall/MRR 按所需事件坐标而非字符串命中；microEvidenceRecall 按所有应找事件，microPropositionCoverage 按所有关键原文命题。Precision 为有返回的题的事件级宏平均，未返回无分母；completeEvidenceGroups 要求所有必要事件及命题完整。clean pass 还要求无禁用命中及权限/引用错误；no-answer 要空结果；无需历史的题在 L1 标记 skip，实际是否查及最终回答准确率待真实模型。模型 token 与时延不可测。本地 wall time 为该批不同题的重复冷 replay，仅工程读数，不证明真实模型提速。\n\n';
for(const p of pairSummary){
 md+='## '+p.arm+' 相对基线\n\n'+JSON.stringify(p.counts)+'\n\n';
 md+='| 类别 | 改善 | 退化 | 不变 | 跳过 |\n|---|---:|---:|---:|---:|\n';
 for(const [cat,n] of Object.entries(p.byCategory))md+='| '+cat+' | '+[n.win,n.loss,n.tie,n.skip].join(' | ')+' |\n';
 md+='\n逐题失败或配对变化（只包括合成数据 ID）：\n\n| ID | outcome | clean prior → candidate | propositions prior → candidate | forbidden prior → candidate |\n|---|---|---|---|---|\n';
 for(const r of pairRows.filter(r=>r.arm===p.arm&&r.outcome!=='skip'&&(!r.before.score.pass||!r.after.score.pass||r.outcome!=='tie'))){const l=r.before.score,h=r.after.score;md+='| '+r.id+' | '+r.outcome+' | '+l.pass+' → '+h.pass+' | '+l.matched+'/'+l.propositionCount+' → '+h.matched+'/'+h.propositionCount+' | '+l.forbiddenHits+' → '+h.forbiddenHits+' |\n';}
 md+='\n';
}
md+='完整逐题证据与诊断见 cases.jsonl；每臂的源代码文件 hash/实际运行参数与输出在各原子目录的 manifest.json。此报告中的比较向量优先权限、原文、strict clean pass，再比较关键命题与禁用/无关证据减少；它不以额外召回或返回字数作为独立胜利。\n';
const manifest={version:1,suite:a.manifest.suite,fixtureHashes:a.manifest.fixtureHashes,budget:a.manifest.budget,arms:all.map(r=>({arm:r.manifest.arm,sourceKind:r.manifest.sourceKind,dir:r.d,codeFingerprint:r.manifest.codeFingerprint,manifestSha256:createHash('sha256').update(readFileSync(join(r.d,'manifest.json'))).digest('hex')}))};
writeFileSync(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');writeFileSync(join(output,'cases.jsonl'),pairRows.map(r=>JSON.stringify(r)).join('\n')+'\n');
writeFileSync(join(output,'summary.json'),JSON.stringify({baseline:a.summary,paired:pairSummary},null,2)+'\n');writeFileSync(join(output,'comparison.md'),md);
console.log(JSON.stringify({output,arms:pairSummary.map(p=>({arm:p.arm,counts:p.counts}))},null,2));

