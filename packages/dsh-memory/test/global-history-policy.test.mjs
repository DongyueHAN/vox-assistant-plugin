import test from 'node:test';
import assert from 'node:assert/strict';
import {historyPolicyDomainSpec,createGlobalHistoryPolicy} from '../src/dsh/global-history-policy.js';
import {memoryDomainSpec} from '../src/dsh/schema.js';
import {memoryTable} from './helpers.mjs';

test('independent policy domain has no v6 schema upgrade and defaults closed',()=>{
 const table=memoryTable(),p=createGlobalHistoryPolicy({table});
 assert.equal(memoryDomainSpec.version,6);assert.equal(Object.hasOwn(memoryDomainSpec.tables,'policy'),false);
 assert.equal(historyPolicyDomainSpec.name,'vox_history_policy');assert.equal(historyPolicyDomainSpec.version,1);
 assert.equal(p.read().enabled,false);assert.equal(table.size,0);assert.equal(p.matches(p.read().revision),false);
 assert.throws(()=>p.change({enabled:true,expectedRevision:p.read().revision}),{code:'CONFIRMATION_REQUIRED'});
});
test('durable explicit enable and immediate in-flight deny before persistence; old epoch can never revive',async()=>{
 const table=memoryTable(),states=[],p=createGlobalHistoryPolicy({table,onChanged:s=>states.push(s)});
 await p.change({enabled:true,confirm:true,expectedRevision:p.read().revision});const onEpoch=p.read().revision;assert.ok(p.matches(onEpoch));
 const put=table.put;let started,release;const entered=new Promise(ok=>started=ok);
 table.put=async(...args)=>{started();await new Promise(ok=>release=ok);return put(...args)};
 const changing=p.change({enabled:false,expectedRevision:onEpoch});
 assert.equal(p.read().enabled,false);assert.equal(p.matches(onEpoch),false);assert.equal(states.at(-1).pending,true);
 await entered;assert.equal(p.read().savedEnabled,true,'old disk row cannot keep runtime authority alive');
 release();await changing;assert.equal(p.read().savedEnabled,false);
 assert.throws(()=>p.change({enabled:true,confirm:true,expectedRevision:onEpoch}),{code:'REVISION_REQUIRED'});
 table.put=put;await p.change({enabled:true,confirm:true,expectedRevision:p.read().revision});
 assert.equal(p.matches(onEpoch),false);assert.ok(p.matches(p.read().revision));
 await p.close();assert.equal(p.read().enabled,false);
 const restart=createGlobalHistoryPolicy({table});assert.equal(restart.read().enabled,true);await restart.close();
});
test('failed OFF save reports failure and stays closed in this runtime; a successful retry persists denial',async()=>{
 const table=memoryTable(),p=createGlobalHistoryPolicy({table});
 await p.change({enabled:true,confirm:true,expectedRevision:p.read().revision});
 const put=table.put;table.put=async()=>{throw Error('disk unavailable')};
 await assert.rejects(p.change({enabled:false,expectedRevision:p.read().revision}),{code:'SAVE_FAILED'});
 assert.equal(p.read().enabled,false);assert.equal(p.read().saveFailed,true);assert.equal(p.read().savedEnabled,true);
 table.put=put;await p.change({enabled:false,expectedRevision:p.read().revision});
 assert.equal(p.read().saveFailed,false);const restart=createGlobalHistoryPolicy({table});assert.equal(restart.read().enabled,false);
 await restart.close();await p.close();
});
test('policy domain unavailable or corrupt record never enables history',()=>{
 const missing=createGlobalHistoryPolicy({});
 assert.equal(missing.read().available,false);assert.equal(missing.read().enabled,false);
 assert.throws(()=>missing.change({enabled:true,confirm:true,expectedRevision:missing.read().revision}),{code:'UNAVAILABLE'});
 const table=memoryTable();table.put('explicit-owner-consent-v1',{enabled:true});const malformed=createGlobalHistoryPolicy({table});
 assert.equal(malformed.read().enabled,false);
});
