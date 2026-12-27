// SPDX-License-Identifier: GPL-3.0-only
// Synthetic only: tests old/new *actually installed* Vox through native host.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
export const inject=['agents','agentPresets','llm','sessionController','connection','connection.authentication','sessionQuery','webServer'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function apply(ctx){
 const home=process.env.DSH_HOME;if(!home)throw Error('isolated upgrade test only');
 const marker=JSON.parse(readFileSync(join(home,'.vox-isolated-home.json'),'utf8'));
 const test=JSON.parse(readFileSync(join(home,'setup-upgrade-phase.json'),'utf8'));
 if(marker.kind!=='vox-isolated-local'||!marker.profile.startsWith('vox-upgrade-')||test.kind!=='vox-setup-upgrade-proof'||!['seed','old-after-failure','new-after-upgrade','removed','reinstalled'].includes(test.phase)||!Number.isInteger(test.port))throw Error('isolated upgrade test only');
 const phase=test.phase,nonce=randomUUID(),origin='http://127.0.0.1:'+test.port;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){const v=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];return v===nonce?ctx.connection.browserPeer:undefined}}));
 const headers={'content-type':'application/json','origin':origin,'x-vox-proof':nonce};
 async function raw(method,payload={}){
  const r=await fetch(origin+'/vox-memory/'+method,{method:'POST',headers,body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload})});return {status:r.status,result:r.status===200?(await r.json()).result:null};
 }
 async function rpc(method,payload={}){const r=await raw(method,payload);assert.equal(r.status,200);assert.ok(r.result?.ok,JSON.stringify(r.result));return r.result.value}
 async function waitFor(fn,label){const end=Date.now()+12000;while(Date.now()<end){const x=await fn();if(x)return x;await sleep(80)}throw Error('Timeout '+label)}
 const saved=join(home,'setup-upgrade-synthetic-receipt.json');
 const route={provider:'vox-test',model:'mock'};
 const bridge=new CompanionBridge(ctx,{timeoutMs:15000});
 async function run(){
  if(phase==='seed'){
   const before=await rpc('state');assert.equal(before.records.length,0);assert.equal(before.historyPolicy,undefined);
   const id=(await bridge.createConversation({unique:true,route})).sessionId;
   assert.equal((await bridge.ask({sessionId:id,text:'记住：我不吃香菜',waitForIdle:true})).text,'DIRECTIVE_ACCEPTED');
   const rec=await waitFor(async()=>((await rpc('state')).records??[]).find(r=>r.text==='我不吃香菜'),'old memory');
   const standard=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:15000});
   const source=(await standard.createConversation({unique:true,route})).sessionId;
   await standard.ask({sessionId:source,text:'SYNTHETIC_SETUP_OLD_HISTORY_MARKER',waitForIdle:true});
   await rpc('action',{type:'set-source',sessionId:source,scope:'personal',enabled:true});
   const s=await rpc('state');
   assert.ok(s.grants.some(g=>g.sourceId===source&&g.enabled!==false),'explicit old grant missing');
   const snap=await ctx.sessionQuery.readSession(source),memorySession=await ctx.sessionQuery.readSession(id);
   const prior={source,id,sourceEventsHash:hash(snap.events),memoryEventsHash:hash(memorySession.events),record:{id:rec.id,revision:rec.revision,text:rec.text,scope:rec.scope},grantCount:s.grants.length};
   writeFileSync(saved,JSON.stringify(prior));
   return {passed:true,phase,oldMemoryWritten:true,oldGrantWritten:true,originalSessionHash:prior.sourceEventsHash,oldGrantCount:prior.grantCount};
  }
  const prior=JSON.parse(readFileSync(saved,'utf8'));
  const source=await ctx.sessionQuery.readSession(prior.source),old=await ctx.sessionQuery.readSession(prior.id);
  assert.equal(hash(source.events),prior.sourceEventsHash);assert.equal(hash(old.events),prior.memoryEventsHash);
  if(phase==='removed'){
   assert.notEqual((await raw('state')).status,200);assert.ok(await ctx.llm.resolveCallConfig(route));
   return {passed:true,phase,originalNativeSessionsUnchanged:true,voxRouteAbsent:true,unrelatedProviderRetained:true};
  }
  const s=await rpc('state'),m=s.records.find(r=>r.id===prior.record.id);
  assert.ok(m);assert.deepEqual({id:m.id,revision:m.revision,text:m.text,scope:m.scope},prior.record);
  if(phase==='old-after-failure'){
   assert.equal(s.historyPolicy,undefined);assert.ok(s.grants.some(g=>g.sourceId===prior.source&&g.enabled!==false));
  }else{
   // New global history permission is isolated from previously granted sources.
   const hp=await rpc('history-policy');assert.equal(hp.enabled,false);
   assert.ok(s.legacyGrantCount>=1);assert.deepEqual(s.grants,[]);
   const denied=await raw('action',{type:'set-history-policy',enabled:true,expectedRevision:hp.revision});assert.equal(denied.result?.error?.code,'CONFIRMATION_REQUIRED');
   assert.equal((await rpc('history-policy')).enabled,false);
  }
  const id=(await bridge.createConversation({unique:true,route})).sessionId;
  const result=await bridge.ask({sessionId:id,text:'晚上吃什么好？',waitForIdle:true});assert.equal(result.text,'FACT_VISIBLE');
  return {passed:true,phase,originalNativeSessionsUnchanged:true,sameMemoryIdRevisionScope:true,modelMockMemoryVisible:true,legacyAuthorizationRetained:phase==='old-after-failure'?s.grants.length:s.legacyGrantCount,...(phase==='old-after-failure'?{}:{globalHistoryDefaultOff:true,unconfirmedEnableDenied:true})};
 }
 const timer=setTimeout(async()=>{try{writeFileSync(join(home,'setup-upgrade-'+phase+'.json'),JSON.stringify(await run()))}catch(e){writeFileSync(join(home,'setup-upgrade-'+phase+'.json'),JSON.stringify({passed:false,error:String(e.stack??e)}))}setTimeout(()=>process.exit(0),350)},1200);
 ctx.effect(()=>()=>clearTimeout(timer));
}
