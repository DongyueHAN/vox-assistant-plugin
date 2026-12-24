import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatToolsConfig} from '../src/dsh/chat-tools-config.js';
import {memoryTable} from './helpers.mjs';
const A='vox_memory_search',B='vox_history_search';
const native=allow=>({id:'tool-registry-native',name:'@deepseek-ai/dsh-tool-registry-native',config:{allow,keep:true}});
const raw=allow=>({id:'chat',name:'对话',plugins:[{id:'persona',name:'persona',config:{x:1}},native(allow)]});
function fixture(allow=['web_search','web_fetch'],metadata=memoryTable()) {
  let state=raw(allow), health=true, safe=true, edits=0;
  let beforeEdit,afterEdit;
  const entry={fiber:{},options:{id:'preset-chat',name:'@deepseek-ai/dsh-agent-preset',get config(){return state;}}};
  const editor={entries:()=>[entry],async edit(e,change) {
    assert.equal(e,entry);edits++;await beforeEdit?.();
    state=change(structuredClone(state),{});await afterEdit?.();
  }};
  const options={metadata,configEditor:()=>editor,profileContext:()=>({name:'isolated-test',dir:process.cwd(),home:process.cwd(),patchPath:process.cwd()}),
    agentPresets:()=>({resolve:async()=>({id:'chat',...(!health?{broken:'synthetic failure hidden'}:{})})}),
    readProfileLayers:()=>{if(!safe)throw new Error('unsafe private path');}};
  return {options,metadata,editor,entry,create:()=>createChatToolsConfig(options),
    get state(){return state;},set state(v){state=v;},get edits(){return edits;},
    set health(v){health=v;},set safe(v){safe=v;},set beforeEdit(v){beforeEdit=v;},set afterEdit(v){afterEdit=v;}};
}
const change=async(c,enabled)=>c.change({enabled,expectedRevision:(await c.status()).revision});
const list=f=>f.state.plugins[1].config.allow;

test('enable and restore preserve original fields and preexisting target names, including after restart',async()=>{
  const f=fixture(['web_search',A]),c=f.create();
  assert.equal((await c.status()).state,'partial');
  let s=await change(c,true);
  assert.deepEqual(s.allowed,[A,B]);assert.deepEqual(s.owned,[B]);assert.equal(s.enabled,true);
  assert.deepEqual(list(f),['web_search',A,B]);assert.equal(f.state.plugins[1].config.keep,true);
  assert.equal(f.state.plugins[0].config.x,1);
  await change(c,true);assert.equal(f.edits,1);await c.close();
  const resumed=f.create();s=await resumed.status();assert.deepEqual(s.owned,[B]);
  f.state.plugins[0].config.x=9; list(f).push('another_tool');
  s=await change(resumed,false);
  assert.deepEqual(list(f),['web_search',A,'another_tool']);assert.equal(f.state.plugins[0].config.x,9);
  assert.deepEqual(s.owned,[]);assert.equal(s.state,'partial');assert.equal(s.canRestore,false);
});

test('observed owner removal relinquishes ownership, re-added name protected',async()=>{
  const f=fixture(),c=f.create();await change(c,true);
  f.state.plugins[1].config.allow=list(f).filter(n=>n!==A);
  assert.deepEqual((await c.status()).owned,[B]);
  list(f).push(A);await change(c,false);
  assert.deepEqual(list(f),['web_search','web_fetch',A]);
});

test('reject malformed native root, disabled registry, multiple roots, and ambiguous layers',async()=>{
  for(const mutate of [
    f=>f.state.plugins[1].config.allow.push('web_search'),
    f=>f.state.plugins[1].disabled=true,
    f=>f.state.plugins.push(native(['web_search'])),
    f=>f.state.plugins.push({name:'@deepseek-ai/dsh-tool-registry-ptc',config:{}}),
    f=>f.state.plugins.push({name:'group',group:true,config:[{name:'@deepseek-ai/dsh-tool-registry-custom'}]}),
    f=>f.state.plugins.push({name:'custom-root',id:'tool-registry-native'}),
    f=>f.state.plugins.push({name:'group',group:true,config:[native(['web_search'])]}),
    f=>f.state.plugins[1].config.allow=null,
    f=>f.safe=false,
    f=>f.entry.options.name='different',
  ]) {
    const f=fixture();mutate(f);const c=f.create();const s=await c.status();
    assert.equal(s.available,false);assert.equal(s.state,'unavailable');assert.doesNotMatch(JSON.stringify(s),/unsafe private path/);
    await assert.rejects(c.change({enabled:true,expectedRevision:s.revision}),{code:'CHAT_CONFIG_UNSAFE'});
    assert.equal(f.edits,0);
  }
});

test('stale confirmation and concurrent owner edit under lock never overwrite',async()=>{
  const f=fixture(),c=f.create(),s=await c.status();
  list(f).push('other');
  await assert.rejects(c.change({enabled:true,expectedRevision:s.revision}),{code:'CHAT_CONFIG_STALE'});
  assert.equal(f.edits,0);
  f.beforeEdit=()=>{ list(f).push('owner_race'); };
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_STALE'});
  assert.deepEqual(list(f),['web_search','web_fetch','other','owner_race']);
  assert.equal((await c.status()).state,'disabled');
});

test('failed nested preset Health compensates only own additions',async()=>{
  const f=fixture(['web_search',A]),c=f.create();
  f.afterEdit=()=>{f.health=!list(f).includes(B);};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_BROKEN'});
  assert.deepEqual(list(f),['web_search',A]);
  assert.equal(f.edits,2);assert.deepEqual((await c.status()).owned,[]);
  assert.equal(f.metadata.get('current').stage,'complete');
});

test('nested failure with intervening config edit remains uncertain, never clobbers',async()=>{
  const f=fixture(),c=f.create();
  f.afterEdit=()=>{f.health=false;list(f).push('owner_tool');};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_RECOVERY'});
  assert.equal(f.edits,1);assert.ok(list(f).includes('owner_tool'));
  assert.equal((await c.status()).state,'needs-recovery');
});

test('ledger write must precede any host edit; recovery after uncertain completed edit requires no config mutation',async()=>{
  const f=fixture(),c=f.create();const store=f.metadata.put;
  f.metadata.put=async()=>{throw Error('private error');};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_STORAGE'});assert.equal(f.edits,0);
  f.metadata.put=store;f.afterEdit=()=>{throw Error('simulated process interruption')};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_RECOVERY'});
  assert.equal(f.edits,1);assert.deepEqual(list(f),['web_search','web_fetch',A,B]);
  const c2=f.create();const s=await c2.status();
  assert.equal(s.state,'enabled');assert.deepEqual(s.owned,[A,B]);assert.equal(f.edits,1);
});

test('concurrent changes serialized and stale duplicate rejected, without second host write',async()=>{
  const f=fixture(),c=f.create(),revision=(await c.status()).revision;
  const [first,second]=await Promise.allSettled([c.change({enabled:true,expectedRevision:revision}),c.change({enabled:true,expectedRevision:revision})]);
  assert.equal(first.status,'fulfilled');assert.equal(second.status,'rejected');assert.equal(second.reason.code,'CHAT_CONFIG_STALE');assert.equal(f.edits,1);
});

test('default profile guard rejects home and launch overlays, symlink/alias paths; accepts empty home',async(t)=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');const {join,resolve}=await import('node:path');
  const base=await mkdtemp(join(tmpdir(),'vox-chat-config-'));
  const home=join(base,'home'),dir=join(base,'profile');
  t.after(async()=>{if(resolve(base).startsWith(resolve(tmpdir())+ (process.platform==='win32'?'\\':'/')))await rm(base,{recursive:true,force:true});});
  await mkdir(home);await mkdir(dir);
  const f=fixture(), profile={name:'isolated-test',dir,home,patchPath:join(dir,'cordis.patch.yml'),overlayPaths:[]};
  f.editor.documentPath=profile.patchPath;f.options.profileContext=()=>profile;delete f.options.readProfileLayers;
  await writeFile(profile.patchPath,'[]\n');
  const c=f.create();assert.equal((await c.status()).available,true);
  await writeFile(join(home,'cordis.patch.yml'),'# empty shared layer\n[]\n');
  assert.equal((await c.status()).available,true);
  await writeFile(join(home,'cordis.patch.yml'),'- id: preset-chat\n  config: {}\n');
  assert.equal((await c.status()).available,false);
  await writeFile(join(home,'cordis.patch.yml'),'[]\n');profile.overlayPaths=[join(base,'overlay.yml')];
  assert.equal((await c.status()).available,false);
  profile.overlayPaths=[];f.editor.documentPath=join(home,'cordis.patch.yml');
  assert.equal((await c.status()).available,false);assert.equal(f.edits,0);
});

test('pending ledger stays visible when profile guard or recovery checkpoint fails',async()=>{
  const f=fixture(),c=f.create();
  f.afterEdit=()=>{throw new Error('interruption');};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_RECOVERY'});
  assert.equal(f.metadata.get('current').stage,'needs-recovery');
  f.safe=false;
  let s=await f.create().status();
  assert.equal(s.state,'needs-recovery');assert.equal(s.available,false);assert.equal(s.canRestore,false);
  assert.deepEqual(s.uncertain,[A,B]);
  f.safe=true;
  const put=f.metadata.put;
  f.metadata.put=async()=>{throw new Error('checkpoint blocked');};
  s=await f.create().status();
  assert.equal(s.state,'needs-recovery');assert.equal(s.available,false);assert.deepEqual(s.uncertain,[A,B]);
  assert.equal(f.metadata.get('current').stage,'needs-recovery');
  f.metadata.put=put;
  s=await f.create().status();
  assert.equal(s.state,'enabled');assert.deepEqual(s.owned,[A,B]);assert.deepEqual(s.uncertain,[]);
});

test('profile identity cannot switch in editor lock even when config is identical',async()=>{
  const f=fixture();let name='isolated-test';
  f.options.profileContext=()=>({name,dir:process.cwd(),home:process.cwd(),patchPath:process.cwd()});
  const c=f.create(); f.beforeEdit=()=>{name='other-profile';};
  await assert.rejects(change(c,true),{code:'CHAT_CONFIG_STALE'});
  assert.deepEqual(list(f),['web_search','web_fetch']);
  assert.equal(f.metadata.get('current').stage,'needs-recovery');
});

test('copied ledger in another profile cannot claim ownership or reconcile, even when config matches',async()=>{
  const original=fixture(),c=original.create();
  await change(c,true);
  const saved=structuredClone(original.metadata.get('current'));
  const copied=fixture(['web_search','web_fetch',A,B]);await copied.metadata.put('current',saved);
  copied.options.profileContext=()=>({name:'unrelated-profile',dir:process.cwd(),home:process.cwd(),patchPath:process.cwd()});
  const different=copied.create(),s=await different.status();
  assert.equal(s.state,'needs-recovery');assert.equal(s.enabled,false);assert.equal(s.available,false);
  assert.deepEqual(s.uncertain,[A,B]);assert.equal(s.canRestore,false);
  await assert.rejects(change(different,false),{code:'CHAT_CONFIG_RECOVERY'});
  assert.deepEqual(copied.metadata.get('current'),saved);assert.equal(copied.edits,0);
});
