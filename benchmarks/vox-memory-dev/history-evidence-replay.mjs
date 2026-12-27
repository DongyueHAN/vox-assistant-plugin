// Development-only fixture. No acceptance answers or model calls.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const pin='67c604e5b86d76e69fcbb085abb1e87bba013c1d', pkg='packages/dsh-memory', source='src/core/search.js';
const gitPath=path=>execFileSync('git',['show',pin+':'+path],{cwd:repo,encoding:'utf8'});
const digest=x=>createHash('sha256').update(x).digest('hex'), normal=x=>x.replace(/\r\n/g,'\n');
const base=normal(gitPath(pkg+'/'+source)), current=normal(readFileSync(process.env.VOX_DEV_CANDIDATE_SOURCE??join(repo,pkg,source),'utf8'));
const files=['src/core/model.js','src/dsh/recall.js','src/dsh/learn.js','src/dsh/directives.js','src/dsh/preset.js'];
function region(text,start,end){
 const a=text.indexOf(start),b=end===null?text.length:text.indexOf(end,a+start.length);
 if(a<0||b<a)throw Error('Ablation boundary missing: '+start);
 return text.slice(a,b);
}
const replace=(text,from,to)=>text.replace(from,()=>to);
function searchFor(arm){
 if(arm==='baseline')return base;
 if(arm==='combined')return current;
 const matchStart='  const exact=hay.indexOf(plan.phrase);', windowStart='  // Find a compact cluster';
 if(arm==='anchors'){
 let code=replace(base,region(base,'const labels=','function originalOffset'),region(current,'const labels=','function originalOffset'));
 return replace(code,region(base,matchStart,windowStart),region(current,matchStart,windowStart));
 }
 if(arm==='windows')return replace(base,region(base,windowStart,null),region(current,windowStart,null));
 throw Error('Unknown arm '+arm);
}
function snapshot(arm){
 const dir=mkdtempSync(join(tmpdir(),'vox-history-dev-'+arm+'-')), target=join(dir,pkg);
 const archive=execFileSync('git',['archive','--format=tar',pin,pkg],{cwd:repo,maxBuffer:256*1024*1024});
 execFileSync('tar',['-xf','-','-C',dir],{input:archive,maxBuffer:64*1024*1024});
 const code=searchFor(arm);
 writeFileSync(join(target,source),code);
 if(['windows','combined'].includes(arm))writeFileSync(join(target,'src/dsh/recall.js'),readFileSync(process.env.VOX_DEV_CANDIDATE_RECALL??join(repo,pkg,'src/dsh/recall.js')));
 return {dir,sha256:digest(code),tool:join(target,'src/dsh/recall.js')};
}
const cases=[
 ['L1','陶鸟 位置','陶鸟藏在北侧玻璃柜第二层。',['北侧玻璃柜第二层']],
 ['L2','陶鸟 存放地点','陶鸟收在北侧玻璃柜第二层。',['北侧玻璃柜第二层']],
 ['L3','陶鸟 放在哪里','陶鸟放进北侧玻璃柜第二层。',['北侧玻璃柜第二层']],
 ['L4','陶鸟 测试位置','陶鸟藏在北侧玻璃柜第二层。',[]],
 ['N1','陶鸟 碧竹88','陶鸟藏在北侧玻璃柜第二层。',[]],
 ['N2','陶鸟 位置','陶鸟是去年收到的礼物。',[]],
 ['N3','陶鸟 位置','另一件东西放在北侧玻璃柜第二层。'+'。'.repeat(180)+'陶鸟是去年收到的礼物。',[]],
 ['N4','陶鸟 位置','陶鸟是去年收到的礼物，文件放在抽屉。',[]],
 ['N5','位置','陶鸟藏在北侧玻璃柜第二层。',[]],
 ['N6','陶鸟 位置','两样道具是陶鸟与纸灯。纸灯放在门边。',[]],
 ['N7','陶鸟 位置','两样道具是陶鸟与纸灯放在门边。',[]],
 ['W1','云弦仪 序列号','云弦仪（'+'详'.repeat(175)+'）本次确认证据，序列号为竹杉7482，按此登记。',['云弦仪','序列号为竹杉7482']],
 ['W2','云弦仪 编号','编号为竹杉7482。'+'补'.repeat(85)+'这是云弦仪的最终记录。',['云弦仪','编号为竹杉7482']],
 ['W3','云弦仪 编号','云弦仪标题。'+'详'.repeat(260)+'云弦仪，编号为竹杉7482。',['云弦仪','编号为竹杉7482']],
 ['W4','云弦仪','注意以下更正以此为准：'+'详'.repeat(80)+'云弦仪此前编号无效；现编号为竹杉7482。',['注意以下更正','现编号为竹杉7482']],
 ['W5','云弦仪 序列号','。'.repeat(450)+'云弦仪，'+'详'.repeat(180)+'序列号经过两轮人工核对以及版本确认之后仍然记录为竹杉7482。'+'。'.repeat(400),['云弦仪','竹杉7482']],
 ['W6','云弦仪','。'.repeat(450)+'旧值禁止使用：'+'说'.repeat(55)+'云弦仪编号为竹杉7482。'+'。'.repeat(400),['旧值禁止使用','云弦仪编号为竹杉7482']],
 ['W7','云弦仪','前置说明（本条已经撤销）'+'详'.repeat(75)+'云弦仪编号为竹杉7482。',['本条已经撤销','云弦仪编号为竹杉7482']],
];
const user=(seq,text)=>({seq,time:seq,type:'user/message',data:{source:{kind:'user',principal:{kind:'owner'}},content:[{type:'text',text}]}});
const session=(id,events)=>({header:{id,agentPreset:'standard',cwd:'/synthetic/history-dev'},inheritedEventCount:0,snapshotEvents:()=>events});
async function evaluate({createHistoryAccess,historyTool},[id,q,body,expect]){
 const recv=session('receiver',[user(1,'请准确检索实验记录。')]),agent={id:'receiver',session:recv};
 const source=session('source',[user(1,body)]),map=new Map();
 const query={async observeSession(id){if(id!=='source')throw Error('unknown test session');return {header:source.header,events:source.snapshotEvents(),inheritedEventCount:0,cursor:1,[Symbol.dispose](){}}},
 async readSurface(id){if(id!=='source')throw Error('unknown test session');return {session:source.header,events:source.snapshotEvents(),inheritedEventCount:0,capturedThroughSeq:1}}};
 const ws={archivedSessionIds:[],list:()=>[{id:'synthetic',sessionIds:['source','receiver']}]};
 const access=createHistoryAccess({grants:{get:k=>map.get(k),entries:()=>map.entries(),put:async(k,v)=>map.set(k,v)},query:()=>query,workspace:()=>ws,receiverOf:a=>a===agent});
 await access.allow('personal','source');
 const stats=[],diagnostics=channel('vox.memory.history-search'),sub=x=>stats.push(x);
 diagnostics.subscribe(sub);
 let envelope;
 try{envelope=await historyTool(access,agent,'personal',()=>true).execute({query:q},{signal:new AbortController().signal});}finally{diagnostics.unsubscribe(sub)}
 const result=envelope.results,proof=result.every(h=>h.sessionId==='source'&&h.seq===1&&h.role==='user'&&h.excerpt.length<=248&&body.includes(h.excerpt));
 const pass=proof&&(expect.length?result.some(h=>expect.every(x=>h.excerpt.includes(x))):result.length===0);
 return {id,pass,proof,found:result.length,bytes:Buffer.byteLength(JSON.stringify(envelope)),stats:stats[0]};
}
const args=process.argv.slice(2),arms=args[0]==='all'?['baseline','anchors','windows','combined']:args.length?[args[0]]:['baseline'];
const result=[];
for(const arm of arms){
 const snap=snapshot(arm),tool=await import(pathToFileURL(snap.tool));
 const rows=[];
 for(const one of cases)rows.push(await evaluate(tool,one));
 const latency=rows.map(c=>c.stats.totalMs).sort((a,b)=>a-b);
 result.push({arm,baselineCommit:pin,fixtureSha256:digest(JSON.stringify(cases)),snapshot:snap.dir,searchSha256:snap.sha256,total:rows.length,passes:rows.filter(c=>c.pass).length,proofFailures:rows.filter(c=>!c.proof).length,p50Ms:latency[Math.ceil(latency.length*0.5)-1],p95Ms:latency[Math.ceil(latency.length*0.95)-1],bytes:rows.reduce((n,c)=>n+c.bytes,0),cases:rows});
}
console.log(JSON.stringify({node:process.version,platform:process.platform,scope:'synthetic development cases only, no model calls',results:result},null,2));