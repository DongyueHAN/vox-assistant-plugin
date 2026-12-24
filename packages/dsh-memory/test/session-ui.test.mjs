// Drive shipped public-slot components with isolated deterministic hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto as crypto} from 'node:crypto';

const source=readFileSync(new URL('../client.js',import.meta.url),'utf8');
const tick=()=>new Promise(ok=>setImmediate(ok));
const personal='personal',workspace='workspace:fixture';
const clone=value=>structuredClone(value);
const ready=(id='ordinary-id')=>({
 sessionId:id,exists:true,workspaceId:'fixture',workspaceTitle:'合成工作区',archived:false,preset:'standard',
 source:{enabled:false,scope:personal,scopes:[],storedScopes:[],allowedScopes:[personal,workspace],defaulted:false},
 receiver:{enabled:false,scope:personal,allowedScopes:[personal,workspace],defaulted:false},
 canToggleSource:true,canToggleReceiver:true,
});

function client(host) {
 let module,current;
 const registrations=new Map(),opened=[];
 const react={
  createElement:(type,props,...children)=>({type,props:props??{},children:children.flat(Infinity)}),
  useState(initial){const instance=current,i=instance.cursor++;if(!(i in instance.hooks))instance.hooks[i]=initial;return[instance.hooks[i],v=>{
   if(!instance.mounted)return;
   const next=typeof v==='function'?v(instance.hooks[i]):v;
   if(!Object.is(next,instance.hooks[i])){instance.hooks[i]=next;instance.dirty=true;}
  }]},
  useRef(initial){const i=current.cursor++;if(!(i in current.hooks))current.hooks[i]={current:initial};return current.hooks[i]},
  useEffect(fn,deps){const instance=current,i=instance.cursor++,old=instance.hooks[i];
   if(!old||deps.some((v,j)=>v!==old.deps[j])){const item={deps,cleanup:old?.cleanup};instance.hooks[i]=item;instance.effects.push(()=>{item.cleanup?.();item.cleanup=fn()})}
  }
 };
 vm.runInNewContext(source,{window:{__ModuleLoader__:{load(o){module=o.factory(()=>react)}}},AbortController,crypto,
  setTimeout,clearTimeout});
 module.apply({
  slots:{inject:(_n,cb)=>cb(),register:(options,fn)=>{registrations.set(options.name,fn);return()=>{}}},
  connection:{rpc:{call:async(_channel,endpoint,payload,signal)=>host.rpc(endpoint,clone(payload),signal)}},
  uiWorkspace:{openSession:id=>opened.push(id)},
 });
 function mount(slot,props={}){
  const panel=registrations.get(slot)(props);
  assert.equal(typeof panel.type,'function','slot is a component wrapper');
  const m={hooks:[],effects:[],cursor:0,dirty:true,mounted:true,tree:null};
  const render=()=>{current=m;m.cursor=0;m.dirty=false;m.tree=panel.type(panel.props);current=undefined;m.effects.splice(0).forEach(e=>e());return m.tree};
  const flush=async()=>{for(let i=0;i<30;i++){if(m.dirty)render();await tick();if(!m.dirty)return m.tree}throw Error('component did not settle')};
  return{flush,render,get tree(){return m.tree},unmount(){m.mounted=false;m.hooks.forEach(h=>h?.cleanup?.())}};
 }
 return{registrations,opened,mount};
}

function nodes(n){
 if(!n||typeof n!=='object')return[];
 if(typeof n.type==='function')return nodes(n.type(n.props));
 return[n,...(n.children??[]).flatMap(nodes)];
}
const textOf=n=>typeof n==='string'?n:!n||typeof n!=='object'?'':typeof n.type==='function'?textOf(n.type(n.props)):(n.children??[]).map(textOf).join('');
const byAria=(ui,label)=>nodes(ui.tree).find(n=>n.props['aria-label']===label);
const button=(ui,name)=>nodes(ui.tree).find(n=>n.type==='button'&&n.children.includes(name));
const byId=(ui,id)=>nodes(ui.tree).find(n=>n.props.id===id);
const choose=(ui,label,value)=>byAria(ui,label).props.onChange({target:{value}});
const sourceSwitch=ui=>byAria(ui,'小紫可检索此会话');
const receiverSwitch=ui=>byAria(ui,'在本会话使用小紫');
const settingsState=()=>({records:[],inactive:[],bindings:[],candidates:[],scopes:[personal,workspace],previews:{personal:'',[workspace]:''},workspaces:[{id:'fixture',scope:workspace,title:'合成工作区'}],grants:[],model:null});
const noOrganization={active:false,activeRequestId:null,runs:[],attention:[]};

test('both supported seats use the same host authorization truth and exact scopes; source-only never enables receiver',async()=>{
 const controls=ready(),calls=[];
 const host={async rpc(method,payload){
  calls.push({method,payload});
  if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='state')return{ok:true,value:{...settingsState(),grants:controls.source.storedScopes.map(scope=>({scope,sourceId:controls.sessionId,workspace:'fixture',grantedAt:1}))}};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='action'){
   if(payload.type==='set-source'){
    const list=controls.source.storedScopes;
    controls.source.storedScopes=payload.enabled?[...new Set([...list,payload.scope])]:list.filter(s=>s!==payload.scope);
    controls.source.scopes=[...controls.source.storedScopes];controls.source.enabled=controls.source.scopes.length>0;
   }else if(payload.type==='set-receiver'){controls.receiver.enabled=payload.enabled;controls.receiver.scope=payload.scope}
   else if(payload.type==='revoke-history'){controls.source.storedScopes=controls.source.storedScopes.filter(s=>s!==payload.scope);controls.source.scopes=[...controls.source.storedScopes];controls.source.enabled=controls.source.scopes.length>0}
   else throw Error('unexpected action');
   return{ok:true,value:{message:'已保存'}};
  }
  throw Error('unexpected endpoint '+method);
 }};
 const c=client(host);
 assert.ok(c.registrations.has('conversation.hero.options')&&c.registrations.has('conversation.session.header.utilities'));
 assert.equal(c.registrations.has('sidebar.workspaces'),false,'does not replace the native workspace tree');
 assert.equal(c.registrations.get('conversation.hero.options')({sessionId:undefined}),null,'no synthetic session id or pre-creation grant');
 const hero=c.mount('conversation.hero.options',{sessionId:controls.sessionId}),header=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId}),settings=c.mount('settings.section');
 try{
  await hero.flush();await header.flush();await settings.flush();
  assert.equal(sourceSwitch(hero).props['aria-checked'],false);assert.equal(receiverSwitch(hero).props['aria-checked'],false);
  assert.equal(hero.tree.props['data-vox-memory-seat'],'hero');assert.equal(header.tree.props['data-vox-memory-seat'],'header');
  assert.equal(calls.filter(c=>c.method==='action').length,0,'mount never grants or enables');
  choose(hero,'小紫检索作用域',workspace);await hero.flush();assert.equal(calls.filter(c=>c.method==='action').length,0,'selection not mutation');
  await sourceSwitch(hero).props.onClick();await hero.flush();await header.flush();await settings.flush();
  assert.deepEqual(calls.filter(c=>c.method==='action').at(-1).payload,{type:'set-source',sessionId:controls.sessionId,scope:workspace,enabled:true});
  assert.equal(sourceSwitch(hero).props['aria-checked'],true);assert.equal(receiverSwitch(hero).props['aria-checked'],false);
  choose(header,'小紫检索作用域',workspace);await header.flush();assert.equal(sourceSwitch(header).props['aria-checked'],true);
  byId(settings,'vox-memory-scope-select').props.onChange({target:{value:workspace}});await settings.flush();
  assert.match(textOf(byId(settings,'vox-memory-history-drawer')),/当前作用域已保存的历史授权（1）/);
  // Personal grant is a separate explicit action; selecting it cannot widen access.
  choose(header,'小紫检索作用域',personal);await header.flush();assert.equal(sourceSwitch(header).props['aria-checked'],false);
  await sourceSwitch(header).props.onClick();await header.flush();await hero.flush();await settings.flush();
  assert.equal(controls.source.storedScopes.length,2);
  await sourceSwitch(hero).props.onClick();await hero.flush();await header.flush();await settings.flush();
  assert.deepEqual(controls.source.storedScopes,[personal]);assert.equal(controls.receiver.enabled,false);
  assert.match(textOf(byId(settings,'vox-memory-history-drawer')),/当前作用域已保存的历史授权（0）/);
  choose(header,'本会话使用小紫的作用域',workspace);await header.flush();
  await receiverSwitch(header).props.onClick();await header.flush();await hero.flush();
  assert.deepEqual(calls.filter(c=>c.method==='action').at(-1).payload,{type:'set-receiver',sessionId:controls.sessionId,scope:workspace,enabled:true});
  assert.deepEqual(controls.source.storedScopes,[personal],'receiver does not grant history');
  assert.equal(receiverSwitch(hero).props['aria-checked'],true);
  byId(settings,'vox-memory-scope-select').props.onChange({target:{value:personal}});await settings.flush();
  await button(settings,'撤销授权').props.onClick();await settings.flush();await header.flush();
  assert.equal(sourceSwitch(header).props['aria-checked'],false,'manual revocation updates switches without another action');
  assert.equal(receiverSwitch(header).props['aria-checked'],true,'manual source revocation preserves receiver');
 }finally{hero.unmount();header.unmount();settings.unmount()}
});

test('stored but ineffective source still permits exact revocation; forbidden scope is not offered; active turn cannot enable receiver',async()=>{
 const controls=ready();controls.source.scope=personal;controls.source.storedScopes=[personal];controls.source.allowedScopes=[workspace];controls.receiver.allowedScopes=[workspace];
 const calls=[],c=client({async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='action'){controls.source.storedScopes=[];return{ok:true,value:{}}}
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId,useSession:select=>select({running:true,removed:false})});
 try{
  await ui.flush();
  assert.equal(sourceSwitch(ui).props['aria-checked'],true);assert.match(textOf(sourceSwitch(ui)),/已存\/不可读/);
  assert.equal(receiverSwitch(ui).props.disabled,true);
  await sourceSwitch(ui).props.onClick();await ui.flush();
  assert.deepEqual(calls.find(c=>c.method==='action').payload,{type:'set-source',sessionId:controls.sessionId,scope:personal,enabled:false});
  assert.equal(nodes(ui.tree).filter(n=>n.type==='select'&&n.props['aria-label']==='小紫检索作用域').length,0,'removed disallowed scope not offered');
 }finally{ui.unmount()}
});

test('stored receiver intent can be shut off even if an inconsistent mount is unavailable',async()=>{
 const controls=ready();controls.receiver={enabled:false,storedEnabled:true,active:false,scope:personal,allowedScopes:[]};
 const calls=[],c=client({async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='action'){controls.receiver.storedEnabled=false;return{ok:true,value:{}}}
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId,useSession:select=>select({running:true,removed:false})});
 try{
  await ui.flush();
  assert.equal(receiverSwitch(ui).props['aria-checked'],true);assert.match(textOf(receiverSwitch(ui)),/已开\/未挂载/);
  assert.equal(receiverSwitch(ui).props.disabled,false);
  await receiverSwitch(ui).props.onClick();await ui.flush();
  assert.deepEqual(calls.find(c=>c.method==='action').payload,{type:'set-receiver',sessionId:controls.sessionId,scope:personal,enabled:false});
  assert.equal(receiverSwitch(ui).props['aria-checked'],false);assert.equal(sourceSwitch(ui).props['aria-checked'],false);
 }finally{ui.unmount()}
});

test('receiver distinguishes native mode direct-search restrictions from independent context, learning and listen grants',async()=>{
 for(const {search,match,notice,absent} of [
  {search:{known:true,memory:false,history:false,program:false},match:/开\/检索受限/,notice:/不可直接使用记忆检索、历史检索工具/,absent:/可能通过程序接口/},
  {search:{known:true,memory:true,history:false,program:true},match:/开\/检索受限/,notice:/不可直接使用历史检索工具.*可能通过程序接口/,absent:/不可直接使用记忆检索/},
  {search:{known:true,memory:false,history:true,program:false},match:/开\/检索受限/,notice:/不可直接使用记忆检索工具/,absent:/历史检索工具/},
  {search:{known:false,memory:true,history:true,program:true},match:/开\/检索待确认/,notice:/暂无法确认当前模式的直接检索工具权限/,absent:/可能通过程序接口/},
  {search:null,match:/开\/检索待确认/,notice:/暂无法确认当前模式的直接检索工具权限/,absent:/可能通过程序接口/},
  {search:{known:true,memory:true,history:true,program:false},match:/^使用小紫 开$/,absent:/检索受限|检索工具权限/}
 ]){
  const controls=ready();controls.preset='chat';
  controls.receiver={enabled:true,storedEnabled:true,active:true,scope:personal,allowedScopes:[personal],search};
  controls.source={enabled:true,scope:personal,scopes:[personal],storedScopes:[personal],allowedScopes:[personal]};
  const calls=[],c=client({async rpc(method,payload){calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};throw Error('unexpected RPC')}});
  const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId});
  try{
   await ui.flush();
   assert.equal(sourceSwitch(ui).props['aria-checked'],true);
   assert.equal(receiverSwitch(ui).props['aria-checked'],true);
   assert.match(textOf(receiverSwitch(ui)),match);
   const content=textOf(ui.tree);
   if(notice){assert.match(content,notice);assert.match(content,/记忆上下文和自动学习仍开启/);assert.match(content,/监听授权独立生效/)}
   assert.doesNotMatch(content,absent);
   assert.match(receiverSwitch(ui).props.title,/取决于原生模式及权限/);
   assert.equal(calls.some(c=>c.method==='action'),false);
  }finally{ui.unmount()}
 }
});

test('virtual listener panel sorts authoritative list, renames durably, collapses and uses native open only',async()=>{
 let name='小紫监听的会话';const calls=[];
 const items=[
  {id:'old',title:'旧会话',updatedAt:1,scopes:[personal],archived:false},
  {id:'archive',title:'归档会话',updatedAt:4,scopes:[personal],archived:true},
  {id:'new',title:'最新会话',updatedAt:9,workspaceId:'fixture',workspaceTitle:'合成工作区',scopes:[workspace],archived:false},
 ];
 const c=client({async rpc(method,payload){
  calls.push({method,payload});
  if(method==='list-listeners')return{ok:true,value:{items:clone(items),name}};
  if(method==='action'&&payload.type==='rename-listeners'){name=payload.name;return{ok:true,value:{message:'名称已保存'}}}
  throw Error('unexpected RPC');
 }});
 assert.ok(c.registrations.has('main')&&c.registrations.has('sidebar.panellist'));
 const ui=c.mount('main');
 try{
  await ui.flush();
  const rows=()=>nodes(ui.tree).filter(n=>n.props.className==='vox-listener-row');
  assert.deepEqual(rows().map(r=>r.props.key),['new','archive','old']);
  assert.match(textOf(rows()[0]),/合成工作区/);
  assert.equal(nodes(rows()[1]).find(n=>n.type==='button').props.disabled,true);
  nodes(rows()[0]).find(n=>n.type==='button').props.onClick();
  assert.deepEqual(c.opened,['new']);assert.equal(calls.filter(c=>c.method==='action').length,0);
  const details=()=>nodes(ui.tree).find(n=>n.type==='details');
  details().props.onToggle({currentTarget:{open:false}});await ui.flush();assert.equal(details().props.open,false);
  details().props.onToggle({currentTarget:{open:true}});await ui.flush();assert.equal(details().props.open,true);
  button(ui,'修改分区名称').props.onClick();await ui.flush();
  byId(ui,'vox-listener-name').props.onChange({target:{value:'合成自定义监听'}});await ui.flush();
  await button(ui,'保存名称').props.onClick();await ui.flush();
  assert.deepEqual(calls.filter(c=>c.method==='action').map(c=>c.payload),[{type:'rename-listeners',name:'合成自定义监听'}]);
  assert.match(textOf(ui.tree),/合成自定义监听/);
  assert.equal(button(ui,'删除分区'),undefined);
 }finally{ui.unmount()}
 const reopened=c.mount('main');try{await reopened.flush();assert.match(textOf(reopened.tree),/合成自定义监听/)}finally{reopened.unmount()}
});

test('settings retains default and stale saved source rows, with effective-state reason and revocation',async()=>{
 const state=settingsState(),calls=[];
 state.grants=[
  {scope:personal,sourceId:'native-xiaozi-default',workspace:'fixture',grantedAt:1,mode:'default',enabled:true},
  {scope:personal,sourceId:'stale-authorized',workspace:'fixture',grantedAt:2,mode:'manual',enabled:true}
 ];
 state.grantAvailability=[
  {scope:personal,sourceId:'native-xiaozi-default',defaulted:true,effective:true,title:'小紫默认'},
  {scope:personal,sourceId:'stale-authorized',effective:false,enabled:true,reason:'原会话工作区已变化',title:'旧授权'}
 ];
 const c=client({async rpc(method,payload){calls.push({method,payload});
  if(method==='state')return{ok:true,value:clone(state)};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='action'){state.grants=state.grants.filter(g=>g.sourceId!==payload.sourceId);return{ok:true,value:{}}}
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('settings.section');
 try{
  await ui.flush();const drawer=()=>byId(ui,'vox-memory-history-drawer');
  assert.match(textOf(drawer()),/默认同域监听/);assert.match(textOf(drawer()),/小紫默认/);
  assert.match(textOf(drawer()),/暂不可检索/);assert.match(textOf(drawer()),/原会话工作区已变化/);
  const stale=nodes(drawer()).find(n=>n.props.key==='stale-authorized');
  await nodes(stale).find(n=>n.type==='button'&&n.children.includes('撤销授权')).props.onClick();await ui.flush();
  assert.deepEqual(calls.find(c=>c.method==='action').payload,{type:'revoke-history',scope:personal,sourceId:'stale-authorized'});
  assert.ok(!textOf(drawer()).includes('stale-authorized'));assert.match(textOf(drawer()),/native-xiaozi-default/);
 }finally{ui.unmount()}
});

test('drawers collapse without discarding manual input or changing authorization',async()=>{
 const calls=[],c=client({async rpc(method,payload){calls.push({method,payload});
  if(method==='state')return{ok:true,value:settingsState()};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  throw Error('unexpected RPC') }});
 const ui=c.mount('settings.section');
 try{
  await ui.flush();
  const history=()=>byId(ui,'vox-memory-history-drawer'),records=()=>byId(ui,'vox-memory-records-drawer');
  assert.ok(history().props.open&&records().props.open);
  byId(ui,'vox-history-id').props.onChange({target:{value:'existing-id-draft'}});await ui.flush();
  history().props.onToggle({currentTarget:{open:false}});records().props.onToggle({currentTarget:{open:false}});await ui.flush();
  assert.equal(history().props.open,false);assert.equal(records().props.open,false);
  history().props.onToggle({currentTarget:{open:true}});records().props.onToggle({currentTarget:{open:true}});await ui.flush();
  assert.equal(byId(ui,'vox-history-id').props.value,'existing-id-draft');
  assert.equal(calls.filter(c=>c.method==='action').length,0);
 }finally{ui.unmount()}
});