/** Lifecycle proof helper loaded ONLY in the temporary acceptance home. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
export const inject=['agents','agentPresets','llm','sessionController','connection','connection.authentication','sessionQuery','webServer'];
export function apply(ctx){
 const home=process.env.DSH_HOME;
 if(!home)throw Error('isolated setup lifecycle test only'); const marker=JSON.parse(readFileSync(join(home,'.vox-isolated-home.json'),'utf8')); const launch=JSON.parse(readFileSync(join(home,'setup-test-phase.json'),'utf8')); if(marker.kind!=='vox-isolated-local'||launch.kind!=='vox-setup-proof-only'||!['installed','removed','reinstalled'].includes(launch.phase)||!Number.isInteger(launch.port))throw Error('isolated setup lifecycle test only');
 const nonce=randomUUID(),origin='http://127.0.0.1:'+launch.port,phase=launch.phase;
 ctx.effect(()=>ctx.connection.authentication.register({authenticate(req){
   const value=req.headers.get?.('x-vox-proof')??req.headers['x-vox-proof'];
   return value===nonce?ctx.connection.browserPeer:undefined;
 }}));
 const headers={'content-type':'application/json','origin':origin,'x-vox-proof':nonce};
 async function stateResponse(){
  return fetch(origin+'/vox-memory/state',{method:'POST',headers,body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'state',payload:null})});
 }
 async function state(){const response=await stateResponse();assert.equal(response.status,200);const r=await response.json();assert.equal(r.result.ok,true);return r.result.value}
 async function routes(){
  const response=await fetch(origin+'/dsh-purple-live/v1/dsh/providers',{headers});return response;
 }
 async function run(){
  const savedFile=join(home,'lifecycle-session.json');
  if(phase==='removed'){
   const persisted=JSON.parse(readFileSync(savedFile,'utf8'));
   const session=await ctx.sessionQuery.readSession(persisted.id);
   assert.deepEqual(session.events,persisted.events);
   assert.notEqual((await stateResponse()).status,200);
   const v=await routes();assert.notEqual(v.status,200);
   const models=await ctx.llm.resolveCallConfig({provider:'vox-test',model:'mock'});assert.ok(models);
   return {passed:true,phase,voxRoutesAbsent:true,mockRemained:true,nativeSessionUnchanged:true};
  }
  // Both routes come from installed bundles, not from a patch importing plugin
  // source. No duplicate preset declared in the fixture.
  const available=await routes();assert.equal(available.status,200);
  assert.ok(JSON.stringify(await available.json()).includes('vox-test'));
  const bridge=new CompanionBridge(ctx,{timeoutMs:12000});
  const creation=await bridge.createConversation({unique:true,route:{provider:'vox-test',model:'mock'}});
  const sessionId=creation.sessionId;
  if(phase==='installed'){
   assert.equal((await state()).records.length,0);
   const result=await bridge.ask({sessionId,text:'记住：我不吃香菜',waitForIdle:true});
   assert.equal(result.text,'DIRECTIVE_ACCEPTED');
   await sleep(150);
   assert.equal((await state()).records[0]?.text,'我不吃香菜');
   await sleep(400);
   const session=await ctx.sessionQuery.readSession(sessionId);
   writeFileSync(savedFile,JSON.stringify({id:sessionId,events:session.events}));
   return {passed:true,phase,bothRoutesActive:true,recordWrittenWithMock:true,platform:process.platform};
  }
  assert.equal((await state()).records[0]?.text,'我不吃香菜');
  const result=await bridge.ask({sessionId,text:'晚上吃什么好？',waitForIdle:true});
  assert.equal(result.text,'FACT_VISIBLE');
  return {passed:true,phase,persistedMemoryVisible:true,bothRoutesActive:true};
 }
 const timer=setTimeout(async()=>{
  try{const result=await run();writeFileSync(join(home,phase+'.json'),JSON.stringify(result));}
  catch(e){writeFileSync(join(home,phase+'.json'),JSON.stringify({error:String(e.stack??e)}));}
  // Only the isolated child process exits, after the native turn and domain
  // writes settle; production scripts never terminate the user's other apps.
  setTimeout(()=>process.exit(0),300);
 },1100);
 ctx.effect(()=>()=>clearTimeout(timer));
}
