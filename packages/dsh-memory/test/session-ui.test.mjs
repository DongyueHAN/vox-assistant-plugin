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

test('hero/header only expose assistant; settings global authorization needs explicit confirmation and independent state',async()=>{
 const controls=ready(),policy={available:true,enabled:false,revision:'off-1'},calls=[];
 const host={async rpc(method,payload){
  calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};
  if(method==='state')return{ok:true,value:{...settingsState(),historyPolicy:clone(policy),legacyGrantCount:1}};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='chat-tools-status')return{ok:true,value:{available:false,state:'unavailable'}};
  if(method==='action'){
   if(payload.type==='set-receiver')controls.receiver.enabled=payload.enabled;
   else if(payload.type==='set-history-policy'){
    assert.equal(payload.expectedRevision,policy.revision);
    if(payload.enabled)assert.equal(payload.confirm,true);policy.enabled=payload.enabled;policy.revision='rev-'+calls.length;
   }else throw Error('unexpected action');
   return{ok:true,value:{message:'已保存'}};
  }
  throw Error('unexpected endpoint '+method);
 }};
 const c=client(host);assert.equal(c.registrations.has('sidebar.workspaces'),false);assert.equal(c.registrations.has('main'),false);assert.equal(c.registrations.has('sidebar.panellist'),false);
 assert.equal(c.registrations.get('conversation.hero.options')({sessionId:undefined}),null);
 const hero=c.mount('conversation.hero.options',{sessionId:controls.sessionId}),header=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId}),settings=c.mount('settings.section');
 const flush=async()=>{await hero.flush();await header.flush();await settings.flush()};
 const actions=()=>calls.filter(c=>c.method==='action').map(c=>c.payload);
 const globalSwitch=()=>byAria(settings,'全局历史检索');
 const expect=(assistant,history)=>{
  for(const ui of [hero,header]){
   assert.equal(sourceSwitch(ui),undefined);assert.equal(receiverSwitch(ui).props['aria-checked'],assistant);
   assert.equal(nodes(ui.tree).filter(n=>n.type==='select').length,0);
   assert.deepEqual(nodes(ui.tree).filter(n=>n.type==='button').map(textOf),['紫 · 助手 '+(assistant?'开':'关')]);
  }
  assert.equal(globalSwitch().props['aria-checked'],history);
 };
 try{
  await flush();expect(false,false);assert.equal(actions().length,0);
  await receiverSwitch(hero).props.onClick();await flush();expect(true,false);
  globalSwitch().props.onClick();await flush();expect(true,false);assert.equal(actions().length,1,'toggle first click only reviews');
  assert.match(textOf(byId(settings,'vox-memory-global-history')),/确认允许小紫检索所有可访问原生会话/);
  await button(settings,'确认开启全局历史检索').props.onClick();await flush();expect(true,true);
  assert.deepEqual(actions()[1],{type:'set-history-policy',enabled:true,expectedRevision:'off-1',confirm:true});
  await receiverSwitch(header).props.onClick();await flush();expect(false,true);
  await globalSwitch().props.onClick();await flush();expect(false,false);
  assert.equal(actions().length,4);assert.equal(actions().some(p=>['set-source','grant-history','revoke-history'].includes(p.type)),false);
  assert.equal(byId(settings,'vox-history-id'),undefined);
 }finally{hero.unmount();header.unmount();settings.unmount()}
});

test('running native turn cannot enable assistant; no stale source control is rendered',async()=>{
 const controls=ready();controls.source.storedScopes=[personal];controls.source.allowedScopes=[];
 const calls=[],c=client({async rpc(method,payload){calls.push({method,payload});if(method==='session-controls')return{ok:true,value:clone(controls)};throw Error('unexpected write')}});
 const ui=c.mount('conversation.session.header.utilities',{sessionId:controls.sessionId,useSession:select=>select({running:true,removed:false})});
 try{await ui.flush();assert.equal(sourceSwitch(ui),undefined);assert.equal(receiverSwitch(ui).props.disabled,true);
  await receiverSwitch(ui).props.onClick();assert.equal(calls.some(c=>c.method==='action'),false);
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
  assert.equal(sourceSwitch(ui),undefined);assert.equal(nodes(ui.tree).filter(n=>n.props.role==='status').length,0);
  await receiverSwitch(ui).props.onClick();await ui.flush();
  assert.ok(nodes(ui.tree).find(n=>n.props.role==='alert'&&textOf(n).includes('助手状态未更新')));
  assert.equal(receiverSwitch(ui).props['aria-checked'],true,'failure does not optimistically change saved state');
  broken=true;await receiverSwitch(ui).props.onClick();await ui.flush();assert.ok(button(ui,'重试读取权限'));
  broken=false;button(ui,'重试读取权限').props.onClick();await ui.flush();assert.ok(receiverSwitch(ui));
 }finally{ui.unmount()}
});


test('retired listener panel is not registered and no old history RPC is sent',()=>{
 const c=client({async rpc(){throw Error('no listener RPC')}});
 assert.equal(c.registrations.has('main'),false);assert.equal(c.registrations.has('sidebar.panellist'),false);
 assert.equal(c.registrations.has('settings.section'),true);
 assert.deepEqual(c.opened,[]);
});

test('settings never presents obsolete grants as active source list, accurately describes global scope',async()=>{
 const state={...settingsState(),historyPolicy:{available:true,enabled:false,revision:'x'},legacyGrantCount:1,
  grants:[{scope:personal,sourceId:'old-secret-fixture-id',enabled:true}]},calls=[];
 const c=client({async rpc(method,payload){calls.push({method,payload});
  if(method==='state')return{ok:true,value:clone(state)};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='chat-tools-status')return{ok:true,value:{available:false,state:'unavailable'}};
  throw Error('unexpected RPC');
 }});
 const ui=c.mount('settings.section');try{await ui.flush();const section=byId(ui,'vox-memory-global-history');
  assert.match(textOf(section),/所有你有权访问的顶层原生会话/);assert.match(textOf(section),/跨工作区/);assert.match(textOf(section),/归档/);
  assert.match(textOf(section),/旧逐会话授权记录保留/);assert.ok(!textOf(ui.tree).includes('old-secret-fixture-id'));
  assert.equal(byId(ui,'vox-memory-history-drawer'),undefined);assert.equal(button(ui,'撤销授权'),undefined);
  assert.equal(calls.some(c=>c.method==='session-catalog'||c.method==='list-listeners'),false);
 }finally{ui.unmount()}
});

test('active records drawer remains collapsible with no authorization mutation; cancel global review is read-only',async()=>{
 const calls=[],c=client({async rpc(method,payload){calls.push({method,payload});
  if(method==='state')return{ok:true,value:{...settingsState(),historyPolicy:{available:true,enabled:false,revision:'x'}}};
  if(method==='organization-status')return{ok:true,value:noOrganization};
  if(method==='chat-tools-status')return{ok:true,value:{available:false,state:'unavailable'}};
  throw Error('unexpected RPC') }});
 const ui=c.mount('settings.section');try{await ui.flush();const records=()=>byId(ui,'vox-memory-records-drawer');assert.ok(records().props.open);
  records().props.onToggle({currentTarget:{open:false}});await ui.flush();assert.equal(records().props.open,false);
  byAria(ui,'全局历史检索').props.onClick();await ui.flush();const section=byId(ui,'vox-memory-global-history');
  nodes(section).find(n=>n.type==='button'&&n.children.includes('取消')).props.onClick();await ui.flush();
  assert.equal(button(ui,'确认开启全局历史检索'),undefined);
  records().props.onToggle({currentTarget:{open:true}});await ui.flush();assert.ok(records().props.open);
  assert.equal(calls.filter(c=>c.method==='action').length,0);
 }finally{ui.unmount()}
});
