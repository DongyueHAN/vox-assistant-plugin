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
 source:{enabled:false,scope:personal,scopes:[],storedScopes:[],allowedScopes:[personal],defaulted:false},
 receiver:{enabled:false,scope:personal,allowedScopes:[personal],defaulted:false},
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
const sourceSwitch=ui=>byAria(ui,'紫 · 检索');
const receiverSwitch=ui=>byAria(ui,'紫 · 助手');
const settingsState=()=>({records:[],inactive:[],bindings:[],candidates:[],scopes:[personal],previews:{personal:''},workspaces:[{id:'fixture',scope:workspace,title:'合成工作区'}],grants:[],model:null});
const noOrganization={active:false,activeRequestId:null,runs:[],attention:[]};

test('hero, header and settings read one saved state; three allowed combinations and no scope selectors',async()=>{
 const controls=ready(),calls=[];
 const setSource=on=>{Object.assign(controls.source,{enabled:on,storedScopes:on?[personal]:[],scopes:on?[personal]:[]})};
 const host={async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='state')return{ok:true,value:{...settingsState(),grants:controls.source.storedScopes.map(scope=>({scope,sourceId:controls.sessionId,workspace:'fixture',grantedAt:1})),grantAvailability:[{scope:personal,sourceId:controls.sessionId,assistantRequired:controls.receiver.enabled}]}};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='chat-tools-status')return{ok:true,value:{available:false,state:'unavailable'}};
  if(method==='action'){
   if(payload.type==='set-source'||payload.type==='grant-history'||payload.type==='revoke-history'){
    assert.ok(!controls.receiver.enabled,'must not be able to revoke a required source');
    setSource(payload.type==='grant-history'||payload.type==='set-source'&&payload.enabled);
   }else if(payload.type==='set-receiver'){
    controls.receiver.enabled=payload.enabled;controls.source.assistantRequired=payload.enabled;if(payload.enabled)setSource(true);
   }else throw Error('unexpected action');
   return{ok:true,value:{message:'已保存'}};
  }
  throw Error('unexpected endpoint '+method);
 }};
 const c=client(host);
 assert.equal(c.registrations.has('sidebar.workspaces'),false);
 assert.equal(c.registrations.get('conversation.hero.options')({sessionId:undefined}),null);
 const hero=c.mount('conversation.hero.options',{sessionId:controls.sessionId}),header=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId}),settings=c.mount('settings.section');
 const flush=async()=>{await hero.flush();await header.flush();await settings.flush()};
 const expect=(source,assistant)=>{
  for(const ui of [hero,header]){
   assert.equal(sourceSwitch(ui).props['aria-checked'],source);assert.equal(receiverSwitch(ui).props['aria-checked'],assistant);
   assert.equal(!!sourceSwitch(ui).props.disabled,assistant);
   assert.equal(nodes(ui.tree).filter(n=>n.type==='select').length,0);
   assert.deepEqual(nodes(ui.tree).filter(n=>n.type==='button').map(textOf),['紫 · 检索 '+(source?'开':'关'),'紫 · 助手 '+(assistant?'开':'关')]);
  }
  assert.equal(nodes(settings.tree).filter(n=>[ 'vox-memory-scope-select','vox-bind-target'].includes(n.props.id)).length,0);
 };
 const actions=()=>calls.filter(c=>c.method==='action').map(c=>c.payload);
 try{
  await flush();expect(false,false);assert.equal(actions().length,0);
  await receiverSwitch(hero).props.onClick();await flush();expect(true,true);
  assert.deepEqual(actions(),[{type:'set-receiver',sessionId:controls.sessionId,scope:personal,enabled:true}],'exactly one host operation couples the pair');
  assert.equal(button(settings,'撤销授权').props.disabled,true);
  await sourceSwitch(header).props.onClick();await flush();expect(true,true);assert.equal(actions().length,1);
  await receiverSwitch(header).props.onClick();await flush();expect(true,false);
  assert.equal(!!button(settings,'撤销授权').props.disabled,false);
  await button(settings,'撤销授权').props.onClick();await flush();expect(false,false);
  await sourceSwitch(hero).props.onClick();await flush();expect(true,false);
  assert.equal(button(settings,'撤销授权').props.disabled,false);
  assert.match(textOf(byId(settings,'vox-memory-history-drawer')),/已保存的历史授权（1）/);
  await sourceSwitch(header).props.onClick();await flush();expect(false,false);
  byId(settings,'vox-history-id').props.onChange({target:{value:controls.sessionId}});await flush();
  await button(settings,'授权该会话').props.onClick();await flush();expect(true,false);
 }finally{hero.unmount();header.unmount();settings.unmount()}
});

test('running native turn cannot enable assistant; stale saved source can still be revoked',async()=>{
 const controls=ready();controls.source.storedScopes=[personal];controls.source.allowedScopes=[];
 const calls=[],c=client({async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='action'){controls.source.storedScopes=[];return{ok:true,value:{}}}
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId,useSession:select=>select({running:true,removed:false})});
 try{
  await ui.flush();assert.equal(sourceSwitch(ui).props['aria-checked'],true);assert.equal(receiverSwitch(ui).props.disabled,true);
  await receiverSwitch(ui).props.onClick();assert.equal(calls.some(c=>c.method==='action'),false);
  await sourceSwitch(ui).props.onClick();await ui.flush();
  assert.deepEqual(calls.find(c=>c.method==='action').payload,{type:'set-source',sessionId:controls.sessionId,scope:personal,enabled:false});
  assert.equal(sourceSwitch(ui).props.disabled,true);
 }finally{ui.unmount()}
});

test('native mode limits and mount diagnostics never move or relabel the controls; errors are actionable',async()=>{
 const controls=ready();controls.preset='chat';controls.receiver={enabled:false,storedEnabled:true,active:false,scope:personal,allowedScopes:[],search:{known:true,memory:false,history:false,program:false}};
 controls.source.enabled=true;controls.source.assistantRequired=true;
 let broken=false;const calls=[],c=client({async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return broken?{ok:false,error:{message:'合成连接故障'}}:{ok:true,value:clone(controls)};
  if(method==='action')return{ok:false,error:{message:'助手状态未更新，请重试'}};
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId});
 try{
  await ui.flush();assert.equal(textOf(receiverSwitch(ui)),'紫 · 助手 开');assert.equal(receiverSwitch(ui).props.disabled,false);
  assert.equal(sourceSwitch(ui).props.disabled,true);assert.equal(nodes(ui.tree).filter(n=>n.props.role==='status').length,0);
  await receiverSwitch(ui).props.onClick();await ui.flush();
  assert.ok(nodes(ui.tree).find(n=>n.props.role==='alert'&&textOf(n).includes('助手状态未更新')));
  assert.equal(receiverSwitch(ui).props['aria-checked'],true,'failure does not optimistically change saved state');
  broken=true;await receiverSwitch(ui).props.onClick();await ui.flush();assert.ok(button(ui,'重试读取权限'));
  broken=false;button(ui,'重试读取权限').props.onClick();await ui.flush();assert.ok(receiverSwitch(ui));
 }finally{ui.unmount()}
});

test('fixed virtual panel lists newest source first without inner drawer, rename or native moves',async()=>{
 const calls=[],items=[
  {id:'old',title:'较早会话',updatedAt:1,archived:false},
  {id:'archive',title:'归档会话',updatedAt:4,archived:true},
  {id:'new',title:'最新会话',updatedAt:9,workspaceTitle:'合成工作区',archived:false}
 ];
 const c=client({async rpc(method){calls.push(method);if(method==='list-listeners')return{ok:true,value:{items:clone(items),name:'以前保存的旧名称'}};throw Error('unexpected write')}});
 const ui=c.mount('main');
 try{
  await ui.flush();
  const rows=()=>nodes(ui.tree).filter(n=>n.props.className==='vox-listener-row');
  assert.deepEqual(rows().map(r=>r.props.key),['new','archive','old']);
  assert.equal(textOf(nodes(ui.tree).find(n=>n.type==='h1')),'小紫监听');assert.equal(nodes(ui.tree).filter(n=>n.type==='details'||n.type==='input').length,0);assert.equal(button(ui,'修改分区名称'),undefined);
  assert.equal(nodes(rows()[1]).find(n=>n.type==='button').props.disabled,true);
  nodes(rows()[0]).find(n=>n.type==='button').props.onClick();assert.deepEqual(c.opened,['new']);
  items.shift();button(ui,'刷新监听列表').props.onClick();await ui.flush();assert.deepEqual(rows().map(r=>r.props.key),['new','archive']);
  assert.deepEqual(calls,['list-listeners','list-listeners']);
 }finally{ui.unmount()}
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
  assert.match(textOf(drawer()),/默认检索来源/);assert.match(textOf(drawer()),/小紫默认/);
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