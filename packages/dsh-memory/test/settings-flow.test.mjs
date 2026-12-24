// Render the shipped settings component with a deterministic hook/effect driver.
// This exercises its actual render and handlers (not a screenshot or DOM emulation).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto as crypto} from 'node:crypto';

const source=readFileSync(new URL('../client.js',import.meta.url),'utf8');
const tick=()=>new Promise(ok=>setImmediate(ok));
const personal='personal',workspace='workspace:fixture';
const defaultState={records:[
 {id:'M1',scope:personal,text:'原文',revision:2,kind:'fact',state:'active',createdAt:1,updatedAt:2,validFrom:1,validTo:null,source:{sessionId:'S1',seq:9,quote:'原始声明'}},
 {id:'M-W',scope:workspace,text:'工作区原文',revision:1,kind:'fact',state:'active',createdAt:1,updatedAt:2,validFrom:1,validTo:null,source:{kind:'user'}},
],inactive:[],bindings:[],scopes:[personal,workspace],previews:{personal:'可见', [workspace]:'工作区可见'},candidates:[],grants:[],model:{provider:'mock-provider',model:'local-test'}};

const row=(requestId,phase,extra={})=>({requestId,scope:personal,phase,diagnostic:'合成状态 '+requestId,startedAt:1,updatedAt:2,finishedAt:3,changed:null,unresolved:[],...extra});
const failed=row('old-failure-0001','failed',{code:'INVALID_PLAN',failedPhase:'validating',startedAt:30,diagnostic:'旧整理失败专用诊断'});
const succeeded=row('old-success-0002','succeeded',{changed:1,startedAt:20,diagnostic:'旧整理成功专用诊断'});
const legacy=row('old-unknown-0003','unknown',{code:'LEGACY_UNKNOWN',startedAt:10,diagnostic:'旧版只记载开始时间'});
const defer=()=>{let resolve;const promise=new Promise(ok=>resolve=ok);return{promise,resolve}};

function mockHost({state=defaultState,entries=[],action,status,catalog,chatTools}={}){
 const ledger=new Map(entries.map(r=>[r.requestId,r])),active=new Map(),calls=[];
 const view=({scope,requestId})=>{
   const runs=[...ledger.values()].filter(r=>r.scope===scope&&(!requestId||r.requestId===requestId))
     .sort((a,b)=>b.startedAt-a.startedAt);
   return {ok:true,value:{runs:runs.slice(0,10),attention:runs.filter(r=>r.phase==='committed'||r.phase==='unknown'&&r.code!=='LEGACY_UNKNOWN'),active:active.has(scope),activeRequestId:active.get(scope)??null}};
 };
 return{ledger,active,calls,view,async rpc(channel,method,payload,signal){
   calls.push({channel,method,payload:structuredClone(payload)});
   if(method==='state')return{ok:true,value:state};
   if(method==='organization-status')return status?status(payload,signal,view):view(payload);
   if(method==='session-catalog'&&catalog)return catalog(payload,signal);
   if(method==='chat-tools-status')return{ok:true,value:chatTools?chatTools():{available:false,state:'unavailable',canEnable:false,canRestore:false}};
   if(method==='action'&&action)return action(payload,{ledger,active},signal);
   throw Error('unexpected RPC '+method);
 }};
}

function mount(host){
 const hooks=[],effects=[],timers=new Map();let timerId=0,cursor=0,entry,section,tree,dirty=true,mounted=true;
 const react={createElement:(type,props,...children)=>({type,props:props??{},children:children.flat(Infinity)}),
  useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;return[hooks[i],v=>{if(!mounted)return;const next=typeof v==='function'?v(hooks[i]):v;if(!Object.is(next,hooks[i])){hooks[i]=next;dirty=true}}]},
  useRef(initial){const i=cursor++;if(!(i in hooks))hooks[i]={current:initial};return hooks[i]},
  useEffect(fn,deps){const i=cursor++,old=hooks[i];if(!old||deps.some((x,j)=>x!==old.deps[j])){const current={deps,cleanup:old?.cleanup};hooks[i]=current;effects.push(()=>{current.cleanup?.();current.cleanup=fn()})}}};
 vm.runInNewContext(source,{window:{__ModuleLoader__:{load(o){entry=o.factory(()=>react)}}},AbortController,crypto,
   setTimeout(fn){const id=++timerId;timers.set(id,fn);return id},clearTimeout(id){timers.delete(id)}});
 entry.apply({slots:{inject:(_n,cb)=>cb(),register:(_s,fn)=>{section=fn}},connection:{rpc:{call:(...args)=>host.rpc(...args)}}});
 const panel=section();
 function render(){cursor=0;dirty=false;tree=panel.type(panel.props);effects.splice(0).forEach(e=>e());return tree}
 async function flush(){
   for(let i=0;i<30;i++){if(dirty)render();await tick();if(!dirty)return tree}
   throw Error('settings hooks did not settle');
 }
 return{render,flush,get tree(){return tree},async poll(){const fns=[...timers.values()];timers.clear();fns.forEach(fn=>fn());await flush()},
  unmount(){mounted=false;for(const hook of hooks)hook?.cleanup?.();timers.clear()}};
}

function nodes(node,{visible=false}={}){
 if(!node||typeof node!=='object')return[];
 if(typeof node.type==='function')return nodes(node.type(node.props),{visible});
 const children=visible&&node.type==='details'&&!node.props.open?node.children.filter(c=>c?.type==='summary'):node.children??[];
 return[node,...children.flatMap(child=>nodes(child,{visible}))];
}
const textOf=node=>typeof node==='string'?node:!node||typeof node!=='object'?'':typeof node.type==='function'?textOf(node.type(node.props)):(node.children??[]).map(textOf).join('');
const button=(tree,name)=>nodes(tree).find(n=>n.type==='button'&&n.children.includes(name));
const card=tree=>nodes(tree).find(n=>n.type==='section'&&n.children[0]?.type==='h2'&&textOf(n.children[0])==='手动整理记忆');
const history=tree=>nodes(card(tree)).find(n=>n.type==='details'&&textOf(n.children[0]).startsWith('最近整理记录'));
const visibleText=tree=>nodes(card(tree),{visible:true}).flatMap(n=>n.children.filter(c=>typeof c==='string')).join(' ');
const currentAlerts=tree=>nodes(card(tree),{visible:true}).filter(n=>n.props.role==='alert');
const assertHistorical=(tree,...texts)=>{
 const details=history(tree);assert.ok(details,'history details exists');assert.notEqual(details.props.open,true);
 assert.ok(textOf(details).includes('历史 · '));
 for(const text of texts){assert.ok(textOf(details).includes(text));assert.ok(!visibleText(tree).includes(text));}
 assert.equal(nodes(details).filter(n=>n.props.role==='alert'||n.props.role==='status').length,0,'history is not a live region');
 assert.equal(nodes(details).filter(n=>n.props.className==='vox-memory-alert').length,0,'history is not an instantaneous red error');
};
const choose=async(ui,scope)=>{
 const select=nodes(ui.tree).find(n=>n.props.id==='vox-memory-scope-select');
 assert.equal(select.props.disabled,false);select.props.onChange({target:{value:scope}});await ui.flush();
};
const request=async ui=>{button(ui.tree,'去重 / 去矛盾').props.onClick();await ui.flush();return button(ui.tree,'确认调用一次并整理').props.onClick};

test('opening, refreshing and remounting shows completed failures, successes and legacy unknown only as collapsed history',async()=>{
 const host=mockHost({entries:[failed,succeeded,legacy]});
 for(let mountNumber=0;mountNumber<2;mountNumber++){
   const ui=mount(host);await ui.flush();
   assertHistorical(ui.tree,failed.diagnostic,succeeded.diagnostic,legacy.diagnostic,'INVALID_PLAN');
   assert.equal(currentAlerts(ui.tree).length,0);assert.equal(button(ui.tree,'去重 / 去矛盾').props.disabled,false);
   button(ui.tree,'刷新整理状态').props.onClick();await ui.flush();
   assertHistorical(ui.tree,failed.diagnostic,succeeded.diagnostic,legacy.diagnostic);
   ui.unmount();
 }
 assert.equal(host.calls.filter(c=>c.method==='action').length,0);
});

test('explicit confirmation only: previous result stays historic while waiting, then present phase and success survive status refresh',async()=>{
 const release=defer(),host=mockHost({entries:[failed,succeeded,legacy],async action(p,{ledger,active}){
   active.set(p.scope,p.requestId);await release.promise;
   const done=row(p.requestId,'succeeded',{startedAt:40,updatedAt:50,changed:2,diagnostic:'本次成功数据',unresolved:[{ids:['M1','M2'],reason:'证据不足'}]});
   ledger.set(p.requestId,done);active.delete(p.scope);return{ok:true,value:{run:done}};
 }});
 const ui=mount(host);await ui.flush();
 assert.ok(textOf(ui.tree).includes('会话 S1'));
 assert.ok(!button(ui.tree,'确认调用一次并整理'));
 const confirm=await request(ui);assert.ok(textOf(card(ui.tree)).includes('mock-provider / local-test'));assert.ok(textOf(card(ui.tree)).includes('离开本机'));
 assert.equal(host.calls.filter(c=>c.method==='action').length,0);
 const pending=confirm();await confirm();await ui.flush();
 const actions=host.calls.filter(c=>c.method==='action');assert.equal(actions.length,1);
 const p=actions[0].payload;
 assert.equal(actions[0].channel,'/vox-memory');assert.equal(p.manual,true);assert.equal(p.scope,personal);assert.equal(p.provider,'mock-provider');
 assert.match(visibleText(ui.tree),/等待宿主记录准备阶段/);
 assertHistorical(ui.tree,failed.diagnostic);assert.equal(currentAlerts(ui.tree).length,0);
 host.ledger.set(p.requestId,row(p.requestId,'calling',{startedAt:40,updatedAt:41,diagnostic:'真实调用阶段'}));
 await ui.poll();assert.match(visibleText(ui.tree),/本次整理 · 正在调用模型/);assert.equal(button(ui.tree,'整理进行中…').props.disabled,true);
 release.resolve();await pending;await ui.flush();
 assert.match(visibleText(ui.tree),/本次整理 · 整理完成/);assert.match(visibleText(ui.tree),/更新 2 条记忆/);assert.match(visibleText(ui.tree),/证据不足/);
 button(ui.tree,'刷新整理状态').props.onClick();await ui.flush();assert.match(visibleText(ui.tree),/本次整理 · 整理完成/);
 assertHistorical(ui.tree,failed.diagnostic);
 ui.unmount();
 const reopened=mount(host);await reopened.flush();assertHistorical(reopened.tree,'本次成功数据',failed.diagnostic);assert.equal(currentAlerts(reopened.tree).length,0);
 reopened.unmount();
});

test('settled current success and failure can be closed without deleting the history, pending commits cannot',async()=>{
 for(const phase of ['succeeded','failed','committed','unknown']){
  const host=mockHost({async action(p,{ledger}){
    const code=phase==='failed'?'PLAN_REFERENCE':phase==='committed'?'CHECKPOINT_PENDING':phase==='unknown'?'COMMIT_UNCERTAIN':null;
    const result=row(p.requestId,phase,{startedAt:55,code,diagnostic:'合成 '+phase,changed:phase==='succeeded'?0:null,checkpointPending:phase==='committed'});
    ledger.set(p.requestId,result);
    return ['failed','unknown'].includes(phase)?{ok:false,error:{message:'合成失败'}}:{ok:true,value:{run:result}};
  }});
  const ui=mount(host);await ui.flush();const confirm=await request(ui);await confirm();await ui.flush();
  const close=nodes(card(ui.tree),{visible:true}).find(n=>n.props['aria-label']==='关闭本次整理结果');
  if(phase==='committed'||phase==='unknown'){assert.equal(close,undefined);assert.match(visibleText(ui.tree),new RegExp('合成 '+phase))}
  else{
    assert.ok(close);close.props.onClick();await ui.flush();
    assertHistorical(ui.tree,'合成 '+phase);assert.equal(currentAlerts(ui.tree).length,0);
    assert.equal(host.ledger.size,1);assert.equal(host.calls.filter(c=>c.method==='action').length,1);
  }
  ui.unmount();
 }
});

test('failure is red only for the explicitly confirmed current request, not a previous run during the next request',async()=>{
 const second=defer();let count=0;
 const host=mockHost({entries:[failed],async action(p,{ledger,active}){
   count++;if(count===1){ledger.set(p.requestId,row(p.requestId,'failed',{startedAt:50,code:'PLAN_REFERENCE',failedPhase:'validating',diagnostic:'当前引用无效'}));return{ok:false,error:{message:'当前 RPC 返回失败'}}}
   active.set(p.scope,p.requestId);await second.promise;
   const r=row(p.requestId,'succeeded',{startedAt:60,changed:0,diagnostic:'下一次成功'});ledger.set(p.requestId,r);active.delete(p.scope);return{ok:true,value:{run:r}};
 }});
 const ui=mount(host);await ui.flush();const first=await request(ui);await first();await ui.flush();
 assert.match(visibleText(ui.tree),/本次整理 · 整理失败/);assert.match(visibleText(ui.tree),/当前引用无效/);
 assert.equal(currentAlerts(ui.tree).length,1);assert.ok(!visibleText(ui.tree).includes('当前 RPC 返回失败'));
 const confirm=await request(ui),pending=confirm();await ui.flush();
 assertHistorical(ui.tree,'当前引用无效',failed.diagnostic);assert.equal(currentAlerts(ui.tree).length,0);
 second.resolve();await pending;await ui.flush();assert.match(visibleText(ui.tree),/下一次成功/);ui.unmount();
});

test('reopening while an actual host request is active follows its exact ID even outside recent list and refreshes records on completion',async()=>{
 const id='active-older-0001',entries=Array.from({length:10},(_,i)=>row('newer-historical-'+i,'failed',{startedAt:10+i}));
 entries.push(row(id,'calling',{startedAt:2,diagnostic:'宿主活动请求'}));
 const host=mockHost({entries});host.active.set(personal,id);
 const ui=mount(host);await ui.flush();
 assert.match(visibleText(ui.tree),/已开始的整理 · 正在调用模型/);assert.match(visibleText(ui.tree),/宿主活动请求/);
 assert.equal(button(ui.tree,'整理进行中…').props.disabled,true);
 assert.ok(host.calls.some(c=>c.method==='organization-status'&&c.payload.requestId===id));
 const before=host.calls.filter(c=>c.method==='state').length;
 host.active.delete(personal);host.ledger.set(id,row(id,'succeeded',{startedAt:2,updatedAt:99,changed:0,diagnostic:'宿主请求结束'}));
 await ui.poll();assert.match(visibleText(ui.tree),/已开始的整理 · 整理完成/);
 assert.ok(host.calls.filter(c=>c.method==='state').length>before);
 assert.equal(host.calls.filter(c=>c.method==='action').length,0);ui.unmount();
});

test('scope switches clear current and ignore a delayed old-scope response; histories remain scoped',async()=>{
 const gate=defer();let hold=false;
 const personalOld=row('personal-history-1','failed',{diagnostic:'个人历史失败'});
 const workspaceOld=row('workspace-old-1','failed',{scope:workspace,diagnostic:'工作区历史失败'});
 const host=mockHost({entries:[personalOld,workspaceOld],async status(p,_signal,view){
   if(hold&&p.scope===personal){const captured=view(p);await gate.promise;return captured}
   return view(p);
 },async action(p,{ledger}){
   const done=row(p.requestId,'succeeded',{scope:p.scope,startedAt:40,changed:1,diagnostic:'个人本次成功'});ledger.set(p.requestId,done);return{ok:true,value:{run:done}};
 }});
 const ui=mount(host);await ui.flush();const confirm=await request(ui);await confirm();await ui.flush();assert.match(visibleText(ui.tree),/个人本次成功/);
 hold=true;button(ui.tree,'刷新整理状态').props.onClick();await ui.flush();await choose(ui,workspace);
 assertHistorical(ui.tree,workspaceOld.diagnostic);assert.ok(!textOf(card(ui.tree)).includes(personalOld.diagnostic));assert.ok(!textOf(card(ui.tree)).includes('个人本次成功'));
 hold=false;gate.resolve();await ui.flush();
 assertHistorical(ui.tree,workspaceOld.diagnostic);assert.equal(currentAlerts(ui.tree).length,0);
 await choose(ui,personal);assertHistorical(ui.tree,personalOld.diagnostic,'个人本次成功');assert.ok(!textOf(card(ui.tree)).includes(workspaceOld.diagnostic));ui.unmount();
});

test('previous checkpoint and uncertain commit remain visibly labeled as requiring verification, even outside recent history',async()=>{
 const pending=row('pending-checkpoint-1','committed',{code:'CHECKPOINT_PENDING',checkpointPending:true,changed:2,diagnostic:'持久提交检查点待核对'});
 const uncertain=row('uncertain-commit-1','unknown',{code:'COMMIT_UNCERTAIN',diagnostic:'提交状态未知待核对'});
 const entries=[...Array.from({length:10},(_,i)=>row('recent-failed-'+i,'failed',{startedAt:50+i})),pending,uncertain];
 const host=mockHost({entries});const ui=mount(host);await ui.flush();
 assert.match(visibleText(ui.tree),/既往整理待核对（不是本次请求）/);
 assert.match(visibleText(ui.tree),/持久提交检查点待核对/);assert.match(visibleText(ui.tree),/提交状态未知待核对/);
 assert.equal(currentAlerts(ui.tree).length,0);assertHistorical(ui.tree,entries[0].diagnostic);
 assert.equal(host.calls.filter(c=>c.method==='action').length,0);ui.unmount();
});

test('a durable current receipt is not overwritten by an older in-flight status response, then checkpoint terminal updates it',async()=>{
 let captured=null;const host=mockHost({async status(p,_signal,view){return captured&&p.requestId===undefined?captured:view(p)},async action(p,{ledger,active}){
   const stale=row(p.requestId,'calling',{updatedAt:11});captured={ok:true,value:{runs:[stale],active:true,activeRequestId:p.requestId}};
   const done=row(p.requestId,'committed',{updatedAt:12,checkpointPending:true,changed:2});ledger.set(p.requestId,done);active.delete(p.scope);return{ok:true,value:{run:done}};
 }});
 const ui=mount(host);await ui.flush();const confirm=await request(ui);await confirm();await ui.flush();
 assert.match(visibleText(ui.tree),/本次整理 · 已提交，等待本地检查点/);assert.ok(!visibleText(ui.tree).includes('本次整理 · 正在调用模型'));
 captured=null;const id=[...host.ledger.keys()][0];host.ledger.set(id,row(id,'succeeded',{updatedAt:13,changed:2}));
 await ui.poll();assert.match(visibleText(ui.tree),/本次整理 · 整理完成/);assert.equal(host.calls.filter(c=>c.method==='action').length,1);ui.unmount();
});

test('connection loss with no durable current run is not replaced by old failure; later status recovers current outcome',async()=>{
 const host=mockHost({entries:[failed],async action(){throw Error('synthetic link break')}});
 const ui=mount(host);await ui.flush();const confirm=await request(ui);await confirm();await ui.flush();
 assert.match(visibleText(ui.tree),/本次整理：整理请求连接中断/);assertHistorical(ui.tree,failed.diagnostic);
 const id=host.calls.find(c=>c.method==='action').payload.requestId;
 host.ledger.set(id,row(id,'succeeded',{startedAt:45,changed:0,diagnostic:'已核对到本次终态'}));
 button(ui.tree,'刷新整理状态').props.onClick();await ui.flush();
 assert.match(visibleText(ui.tree),/已核对到本次终态/);assert.equal(currentAlerts(ui.tree).length,0);ui.unmount();
});
const sectionOf=(tree,title)=>nodes(tree).find(n=>n.type==='section'&&n.children[0]?.type==='h2'&&textOf(n.children[0])===title);
const inputOf=(tree,id)=>nodes(tree).find(n=>n.props.id===id);
const nativeId='ordinary-fixture-full-id-12345',blankId='xiaozi-blank-full-id-12345';
const candidate=(id,role,title,extra={})=>({id,role,title,workspaceId:'fixture',workspaceTitle:'合成工作区',archived:false,agentAvailable:true,running:false,blank:false,selectable:true,reason:'合成元数据候选',...extra});
test('native picker explicitly loads metadata, selects without granting, scopes grants and separates default/manual bindings from memory sources',async()=>{
 const state=structuredClone(defaultState);
 state.workspaces=[{id:'fixture',scope:workspace,title:'合成工作区'}];
 state.records[0].source={...state.records[0].source,kind:'user',rule:'explicit-v1'};
 state.records[1].source={kind:'user',actor:'vox-memory-ui'};
 state.bindings=[
  {sessionId:'xiaozi-default-id',scope:personal,source:'preset',createdAt:1,updatedAt:2},
  {sessionId:'xiaozi-manual-id',scope:personal,source:'user',createdAt:1,updatedAt:2},
  {sessionId:'xiaozi-other-scope',scope:workspace,source:'user',createdAt:1,updatedAt:2},
 ];
 state.bindingAvailability=[{sessionId:'xiaozi-default-id',archived:true,mode:'not-open',scopeMatches:true},{sessionId:'xiaozi-manual-id',archived:false,mode:'live-xiaozi',scopeMatches:true}];
 state.grants=[{scope:workspace,sourceId:'outside-personal-grant',workspace:'fixture',grantedAt:1}];
 state.wipeCounts={personal:{candidates:3,writes:4,queued:1},[workspace]:{candidates:0,writes:0,queued:0}};
 const host=mockHost({state,async catalog(p){
   const items=p.purpose==='history'?[candidate(nativeId,'ordinary','普通归档标题',{archived:true}),candidate('small-private-id','xiaozi','不合资格小紫',{selectable:false,reason:'这是小紫会话，不是普通来源'})]:[candidate(blankId,'xiaozi','空白小紫',{blank:true})];
   return{ok:true,value:{scope:p.scope,purpose:p.purpose,items,related:[],total:items.length}};
 },async action(p){
   if(p.type==='grant-history'){
     if(p.sourceId==='incorrect-id')return{ok:false,error:{message:'这是小紫会话，不是普通 DSH 历史来源。'}};
     state.grants.push({scope:p.scope,sourceId:p.sourceId,workspace:'fixture',grantedAt:12});return{ok:true,value:{message:'已授权该历史会话；未复制或学习其内容。'}};
   }
   if(p.type==='bind-session'){state.bindings.push({scope:p.scope,sessionId:p.sessionId,source:'user',createdAt:1,updatedAt:2});return{ok:true,value:{message:'已更改小紫会话的作用域；没有复制任何记忆。'}}}
   if(p.type==='wipe'){state.records=state.records.filter(r=>r.scope!==p.scope);return{ok:true,value:{message:'已删除记忆；绑定与授权仍保留。'}}}
   throw Error('unexpected action');
 }});
 const ui=mount(host);await ui.flush();
 const his=()=>inputOf(ui.tree,'vox-memory-history-drawer'),bind=()=>sectionOf(ui.tree,'小紫会话作用域绑定');
 assert.ok(textOf(ui.tree).includes('自动学习（小紫用户陈述）'));
 assert.ok(textOf(bind()).includes('自动默认绑定（1）'));assert.ok(textOf(bind()).includes('手动绑定（1）'));
 assert.ok(textOf(bind()).includes('已归档，保留绑定'));assert.ok(!textOf(bind()).includes('xiaozi-other-scope'));
 assert.ok(!textOf(his()).includes('outside-personal-grant'));assert.equal(host.calls.filter(c=>c.method==='session-catalog').length,0);
 const wrong=inputOf(ui.tree,'vox-history-id');wrong.props.onChange({target:{value:'incorrect-id'}});await ui.flush();
 await button(his(),'授权该会话').props.onClick();await ui.flush();
 assert.ok(textOf(his()).includes('这是小紫会话，不是普通 DSH 历史来源。'));
 assert.ok(!nodes(ui.tree).filter(n=>n.props.role==='alert').some(n=>!nodes(his()).includes(n)),'error is local');
 const search=nodes(his()).find(n=>n.props['aria-label']==='筛选 DSH 会话');
 search.props.onChange({target:{value:'普通归档'}});await ui.flush();
 await button(his(),'查找 DSH 会话').props.onClick();await ui.flush();
 assert.deepEqual(host.calls.find(c=>c.method==='session-catalog').payload,{scope:personal,purpose:'history',query:'普通归档'});
 assert.ok(textOf(his()).includes(nativeId));assert.ok(textOf(his()).includes('普通归档标题'));assert.ok(textOf(his()).includes('已归档'));
 const picks=nodes(his()).filter(n=>n.type==='button'&&n.children.includes('选择此历史会话'));
 assert.equal(picks[1].props.disabled,true);assert.ok(!picks[0].props.disabled);
 picks[0].props.onClick();await ui.flush();assert.equal(inputOf(ui.tree,'vox-history-id').props.value,nativeId);
 assert.equal(host.calls.filter(c=>c.method==='action').length,1,'select is not grant');
 await button(his(),'授权该会话').props.onClick();await ui.flush();
 assert.equal(host.calls.filter(c=>c.method==='action').at(-1).payload.sourceId,nativeId);
 assert.ok(textOf(his()).includes('当前作用域已保存的历史授权（1）'));
 await button(bind(),'查找小紫会话').props.onClick();await ui.flush();
 button(bind(),'选择此小紫会话').props.onClick();await ui.flush();
 assert.equal(inputOf(ui.tree,'vox-bind-id').props.value,blankId);
 const select=inputOf(ui.tree,'vox-bind-target');assert.ok(textOf(select).includes('工作区 · 合成工作区'));
 select.props.onChange({target:{value:workspace}});await ui.flush();
 await button(bind(),'绑定空白小紫会话').props.onClick();await ui.flush();
 assert.deepEqual(host.calls.filter(c=>c.method==='action').at(-1).payload,{type:'bind-session',sessionId:blankId,scope:workspace});
 const wipe=()=>nodes(ui.tree).find(n=>n.type==='details'&&textOf(n.children[0])==='永久删除当前作用域的记忆');
 assert.ok(textOf(wipe()).includes('个人（personal）'));assert.ok(textOf(wipe()).includes('保留 2 个小紫会话绑定、1 个历史授权'));
 assert.ok(textOf(wipe()).includes('3 条候选'));assert.ok(button(wipe(),'永久删除当前作用域的记忆').props.disabled);
 inputOf(ui.tree,'vox-memory-wipe-confirm').props.onChange({target:{value:'DELETE'}});await ui.flush();
 await button(wipe(),'永久删除当前作用域的记忆').props.onClick();await ui.flush();
 assert.deepEqual(host.calls.filter(c=>c.method==='action').at(-1).payload,{type:'wipe',scope:personal,confirmText:'DELETE'});
 assert.ok(textOf(bind()).includes('自动默认绑定（1）'));assert.ok(textOf(his()).includes('当前作用域已保存的历史授权（1）'));
 await choose(ui,workspace);
 assert.ok(textOf(his()).includes('outside-personal-grant'));assert.ok(!textOf(his()).includes(nativeId));
 assert.ok(textOf(bind()).includes('xiaozi-other-scope'));assert.ok(!textOf(bind()).includes('xiaozi-default-id'));
 assert.ok(textOf(ui.tree).includes('人工录入 / 纠正（设置）'));assert.ok(textOf(wipe()).includes('合成工作区（workspace:fixture）'));
 assert.equal(inputOf(ui.tree,'vox-memory-wipe-confirm').props.value,'');ui.unmount();
});

test('correction editor is a normal-height flow container, save and cancel target the exact revision',async()=>{
 const state=structuredClone(defaultState);
 state.records.push({...state.records[0],id:'M2',text:'第二条合成记录',revision:1});
 const host=mockHost({state,async action(p){const record=state.records.find(r=>r.id===p.id);assert.equal(record.revision,p.expected.revision);record.text=p.text;record.revision++;return{ok:true,value:{message:'已保存纠正'}}}});
 const ui=mount(host);await ui.flush();
 const first=()=>nodes(ui.tree).find(n=>n.props.key==='M1'&&n.props.className==='vox-memory-item');
 button(first(),'纠正').props.onClick();await ui.flush();
 let editor=nodes(first()).find(n=>n.props.className==='vox-memory-editor');assert.ok(editor);
 assert.ok(nodes(editor).some(n=>n.type==='textarea'));assert.ok(button(editor,'保存纠正'));assert.ok(button(editor,'取消'));
 nodes(editor).find(n=>n.type==='textarea').props.onChange({target:{value:'用户改写后的合成原文'}});await ui.flush();
 await button(first(),'保存纠正').props.onClick();await ui.flush();
 assert.ok(textOf(first()).includes('用户改写后的合成原文'));assert.ok(textOf(first()).includes('第 3 版'));
 assert.deepEqual(host.calls.find(c=>c.method==='action').payload,{type:'correct',id:'M1',expected:{scope:personal,revision:2},text:'用户改写后的合成原文'});
 button(first(),'纠正').props.onClick();await ui.flush();button(first(),'取消').props.onClick();await ui.flush();
 assert.ok(!nodes(first()).some(n=>n.type==='textarea'));assert.equal(host.calls.filter(c=>c.method==='action').length,1);
 assert.ok(textOf(ui.tree).includes('第二条合成记录'));ui.unmount();
});

const configCard=tree=>nodes(tree).find(n=>n.props.id==='vox-memory-chat-tools');
const memoryTool='vox_memory_search',historyTool='vox_history_search';
test('native chat configuration explicitly confirms exact additions/restoration, preserves preexisting permission, fences duplicate clicks',async()=>{
 const status={available:true,enabled:false,revision:'rev1',owned:[],allowed:[memoryTool],state:'partial',profile:'当前合成配置',canEnable:true,canRestore:false};
 const release=defer();
 const host=mockHost({chatTools:()=>structuredClone(status),async action(p){
  if(p.enabled){await release.promise;Object.assign(status,{enabled:true,revision:'rev2',owned:[historyTool],allowed:[memoryTool,historyTool],state:'enabled',canEnable:false,canRestore:true,restartRequired:true})}
  else Object.assign(status,{enabled:false,revision:'rev3',owned:[],allowed:[memoryTool],state:'partial',canEnable:true,canRestore:false});
  return{ok:true,value:{}};
 }});
 const ui=mount(host);
 try{
  await ui.flush();
  assert.match(textOf(configCard(ui.tree)),/原先已允许（保留）：vox_memory_search/);
  assert.match(textOf(configCard(ui.tree)),/尚缺：vox_history_search/);
  assert.match(textOf(configCard(ui.tree)),/当前合成配置/);
  assert.equal(button(ui.tree,'恢复原配置').props.disabled,true);
  button(ui.tree,'开启原生对话检索支持').props.onClick();await ui.flush();
  assert.match(textOf(configCard(ui.tree)),/确认仅新增以下工具到当前 DSH 原生对话模式：vox_history_search/);
  assert.equal(host.calls.filter(c=>c.method==='action').length,0);
  const confirm=button(ui.tree,'确认开启检索支持').props.onClick;
  const pending=confirm();await confirm();await ui.flush();
  assert.deepEqual(host.calls.filter(c=>c.method==='action').map(c=>c.payload),[{type:'configure-chat-tools',enabled:true,expectedRevision:'rev1',confirm:true}]);
  assert.equal(button(ui.tree,'恢复原配置').props.disabled,true);
  release.resolve();await pending;await ui.flush();
  assert.match(textOf(configCard(ui.tree)),/插件管理的新增项：vox_history_search/);
  assert.match(textOf(configCard(ui.tree)),/需要重启宿主或新建原生 Agent/);
  assert.equal(button(ui.tree,'开启原生对话检索支持').props.disabled,true);
  button(ui.tree,'恢复原配置').props.onClick();await ui.flush();
  assert.match(textOf(configCard(ui.tree)),/确认仅移除本插件管理的以下已允许工具：vox_history_search/);
  await button(ui.tree,'确认恢复原配置').props.onClick();await ui.flush();
  assert.deepEqual(host.calls.filter(c=>c.method==='action').at(-1).payload,{type:'configure-chat-tools',enabled:false,expectedRevision:'rev2',confirm:true});
  assert.match(textOf(configCard(ui.tree)),/原先已允许（保留）：vox_memory_search/);
  assert.equal(button(ui.tree,'恢复原配置').props.disabled,true);
 }finally{ui.unmount()}
});

test('configuration conflicts or lost response require a fresh confirmation, local error and verified status; no automatic mutation',async()=>{
 let status={available:true,enabled:false,revision:'old',owned:[],allowed:[],state:'disabled',canEnable:true,canRestore:false};
 let attempts=0;
 const host=mockHost({chatTools:()=>structuredClone(status),async action(){
  attempts++;
  if(attempts===1){status={...status,revision:'other',allowed:[memoryTool],state:'partial'};return{ok:false,error:{code:'REVISION_CONFLICT',message:'synthetic'}}}
  status={...status,revision:'uncertain',state:'needs-recovery',canEnable:false,canRestore:true,owned:[historyTool],reason:'合成待恢复说明'};
  throw Error('synthetic transport failure');
 }});
 const ui=mount(host);
 try{
  await ui.flush();button(ui.tree,'开启原生对话检索支持').props.onClick();await ui.flush();
  const confirm=button(ui.tree,'确认开启检索支持').props.onClick;await confirm();await ui.flush();
  assert.match(textOf(configCard(ui.tree)),/不会自动重试/);
  assert.match(textOf(configCard(ui.tree)),/尚缺：vox_history_search/);
  assert.equal(button(ui.tree,'确认开启检索支持'),undefined);await confirm();assert.equal(attempts,1);
  button(ui.tree,'开启原生对话检索支持').props.onClick();await ui.flush();
  await button(ui.tree,'确认开启检索支持').props.onClick();await ui.flush();
  assert.equal(attempts,2);
  assert.match(textOf(configCard(ui.tree)),/不能据此判断是否已写入/);
  assert.match(textOf(configCard(ui.tree)),/需要恢复 \/ 核对/);
  assert.match(textOf(configCard(ui.tree)),/合成待恢复说明/);
  assert.equal(button(ui.tree,'开启原生对话检索支持').props.disabled,true);
  assert.equal(button(ui.tree,'恢复原配置').props.disabled,false);
  assert.equal(nodes(ui.tree).filter(n=>n.props.role==='alert'&&textOf(n).includes('配置请求连接中断')).length,1);
  button(ui.tree,'刷新检索配置').props.onClick();await ui.flush();assert.equal(attempts,2);
 }finally{ui.unmount()}
});
test('unverified ownership is visible even when profile unavailable, never appears as a managed or removable tool',async()=>{
 for(const available of [true,false]){
  const status={available,enabled:false,revision:'uncertain',owned:[],allowed:available?[memoryTool,historyTool]:[],uncertain:[historyTool,'not-a-vox-tool'],state:'needs-recovery',canEnable:false,canRestore:false};
  const host=mockHost({chatTools:()=>structuredClone(status)});
  const ui=mount(host);
  try{
   await ui.flush();const content=textOf(configCard(ui.tree));
   assert.match(content,/待核对的工具名：vox_history_search；尚未确认归属，当前不能安全自动恢复/);
   assert.doesNotMatch(content,/插件管理的新增项：vox_history_search|非插件管理项[^：]+：[^：]*vox_history_search|not-a-vox-tool/);
   assert.equal(button(ui.tree,'恢复原配置').props.disabled,true);
   assert.equal(button(ui.tree,'开启原生对话检索支持').props.disabled,true);
   button(ui.tree,'恢复原配置').props.onClick();await ui.flush();assert.equal(button(ui.tree,'确认恢复原配置'),undefined);
   button(ui.tree,'刷新检索配置').props.onClick();await ui.flush();
   assert.equal(host.calls.some(c=>c.method==='action'),false);
  }finally{ui.unmount()}
 }
});
