import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceScope} from '../src/core/index.js';
import {createSessionCatalog} from '../src/dsh/session-catalog.js';

const personal='personal',alpha=workspaceScope('A'),beta=workspaceScope('B');
const signal=new AbortController().signal;
const summary=(id,preset,title,extra={})=>({
 sessionId:id,updatedAt:5,agentAvailable:false,running:false,blank:false,formatStatus:'current',cwd:'/internal-metadata-only',
 projections:{values:{agentPreset:preset,title,sensitiveUnused:'must-not-be-returned'}},...extra
});
test('native metadata normalizes visible summaries without content scanning or agent activation',async()=>{
 const groups=[{id:'A',title:'Workspace A',sessionIds:['live','cold','derived']},{id:'B',title:'Workspace B',sessionIds:['unknown']}];
 const archivedSessionIds=['cold'];
 let lists=0,contentCalls=0,activated=0;
 const controller={
  async list(_payload,s){assert.equal(s,signal);lists++;return {items:[
   summary('live','vox-companion','Current Standard',{agentAvailable:true,running:true,blank:false,updatedAt:100}),
   summary('cold','vox-companion','Archived',{updatedAt:70}),
   summary('derived','standard','Fork',{parentSessionId:'live'}),
   summary('unknown',null,'Unknown',{formatStatus:'migration-required'}),
   summary('wrong/id','standard','not-a-valid-id'),
  ]}},
  async readSession(){contentCalls++;throw Error('never invoke')},
  async readSurface(){contentCalls++;throw Error('never invoke')},
  async resolveAgent(){activated++;throw Error('never invoke')},
 };
 const catalog=createSessionCatalog({controller:()=>controller,workspace:()=>({list:()=>groups,archivedSessionIds}),
  agentFor:id=>id==='live'?{preset:'standard'}:undefined,presetOf:agent=>agent.preset});
 const rows=await catalog.metadata(signal);
 assert.deepEqual(rows.map(r=>r.id),['live','cold','derived','unknown']);
 assert.equal(rows[0].preset,'standard','the live role overrides cached preset');
 assert.equal(rows[0].workspaceId,'A');
 assert.equal(rows[0].running,true);
 assert.equal(rows[0].blank,false);
 assert.equal(rows[0].membershipKnown,true);
 assert.equal(rows[0].cwd,'/internal-metadata-only');
 assert.equal(rows[1].preset,'vox-companion');
 assert.equal(rows[1].archived,true);
 assert.equal(rows[1].exists,true);
 assert.equal(rows[2].role,'derived');
 assert.equal(rows[3].formatStatus,'migration-required');
 assert.doesNotMatch(JSON.stringify(rows),/sensitiveUnused|must-not-be-returned/);
 const result=await catalog.list({scope:alpha,purpose:'history'},signal);
 assert.deepEqual(result.items.map(r=>r.id),['live']);
 // Internal cwd is necessary for the policy to compare pinned source
 // metadata; the existing owner picker returns only display columns.
 assert.doesNotMatch(JSON.stringify(result),/internal-metadata-only/);
 assert.equal((await catalog.metadataOne('cold',signal)).id,'cold');
 assert.equal(await catalog.metadataOne('missing',signal),null);
 assert.equal(lists,4);
 assert.equal(contentCalls,0);assert.equal(activated,0);
 assert.equal(await catalog.metadataOne('live',AbortSignal.abort()).catch(e=>e.name),'AbortError');
});

test('metadataOne uses a live metadata projection when available and does not enumerate the native list',async()=>{
 const session={header:{id:'live',createdAt:3,cwd:'/test'}};
 let lists=0,projected=0;
 const agent={session,status:'idle',preset:'standard'};
 const catalog=createSessionCatalog({
  controller:()=>({async list(){lists++;return{items:[summary('cold','standard','Fallback')]}}}),
  workspace:()=>({list:()=>[{id:'A',title:'Workspace',sessionIds:['live']}],archivedSessionIds:[]}),
  agentFor:id=>id==='live'?agent:undefined,presetOf:a=>a.preset,
  liveMetadata:s=>{assert.equal(s,session);projected++;return{blank:true,lastPromptAt:12}},
  titleOf:s=>{assert.equal(s,session);return 'Live title'},
 });
 const row=await catalog.metadataOne('live',signal);
 assert.equal(row.updatedAt,12);
 assert.equal(row.title,'Live title');
 assert.equal(row.blank,true);
 assert.equal(row.agentAvailable,true);
 assert.equal(row.cwd,'/test');
 assert.equal(row.preset,'standard');
 assert.equal(lists,0);
 assert.equal(projected,1);
 assert.equal((await catalog.metadataOne('cold',signal)).title,'Fallback');
 assert.equal(lists,1);
});

test('history picker remains ordinary-first, shows same-scope private source restrictions and stale grants separately',async()=>{
 const catalog=createSessionCatalog({
  controller:()=>({async list(){return{items:[
   summary('ordinary','standard','Ordinary'),summary('overlay','standard','Overlay'),summary('unknown-private','standard','Unknown private'),summary('xiaozi','vox-companion','Xiaozi')]}}}),
  workspace:()=>({list:()=>[{id:'A',title:'Workspace A',sessionIds:['ordinary','overlay','unknown-private','xiaozi']}],archivedSessionIds:[]}),
  privateScopeOf:id=>id==='overlay'?alpha:id==='unknown-private'?undefined:null,
 });
 const personalView=await catalog.list({scope:personal,purpose:'history'},signal);
 assert.deepEqual(personalView.items.map(r=>r.id),['ordinary','overlay','unknown-private']);
 assert.equal(personalView.items[0].selectable,true);
 for(const id of ['overlay','unknown-private']){
  const row=personalView.items.find(r=>r.id===id);
  assert.equal(row.selectable,false);assert.match(row.reason,/私有记忆/u);
 }
 const same=(await catalog.list({scope:alpha,purpose:'history',query:'Overlay'},signal)).items[0];
 assert.equal(same.selectable,true);assert.match(same.reason,/同一记忆作用域/u);
 const x=(await catalog.list({scope:alpha,purpose:'history',query:'Xiaozi'},signal)).items[0];
 assert.equal(x.selectable,false);
 const availability=catalog.describe([],[
  {sourceId:'ordinary',scope:beta,workspace:'B',enabled:true,effective:false,reason:'stale'},
  {sourceId:'xiaozi',scope:alpha,workspace:'A',mode:'default',enabled:true},
 ]).grantAvailability;
 assert.equal(availability[0].workspaceMatches,false);
 assert.equal(availability[0].enabled,true);assert.equal(availability[0].effective,false);
 assert.equal(availability[1].defaulted,true);
});
