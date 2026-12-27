import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {MemoryError} from '../core/model.js';

// Separate narrow domain: v6 vox_memory schema stays byte-for-byte the same.
// Rollback to an old plugin can ignore this domain and retain its own grants.
const recordSchema=z.object({
  version:z.literal(1),enabled:z.boolean(),epoch:z.string().min(1),changedAt:z.number().int().nonnegative(),
}).strict();
export const historyPolicyDomainSpec={
  name:'vox_history_policy',version:1,layout:'per-record',tables:{policy:{valueSchema:recordSchema}},
};
const KEY='explicit-owner-consent-v1',DEFAULT=Object.freeze({version:1,enabled:false,epoch:'disabled-v1',changedAt:0});
export function createGlobalHistoryPolicy({table,onChanged=()=>{},clock=Date.now}={}){
  const stored=recordSchema.safeParse(table?.get(KEY));
  let saved=stored.success?stored.data:DEFAULT,revision=saved.epoch,failed=false,pending=null,closed=false,serial=Promise.resolve();
  const read=()=>({available:!!table&&!closed,enabled:!!table&&!closed&&!pending&&!failed&&saved.enabled,revision,
    savedEnabled:saved.enabled,changedAt:saved.changedAt,pending:!!pending,saveFailed:failed});
  function notify(){try{onChanged(read())}catch{}}
  function matches(epoch){const state=read();return state.enabled&&state.revision===epoch;}
  function change({enabled,confirm,expectedRevision},signal){
    if(!table||closed)throw new MemoryError('UNAVAILABLE','全局历史授权设置不可用，历史检索保持关闭。');
    if(typeof enabled!=='boolean')throw new MemoryError('INVALID_INPUT','请选择开启或关闭历史检索。');
    if(enabled&&confirm!==true)throw new MemoryError('CONFIRMATION_REQUIRED','请明确确认所有可访问原生会话的历史使用范围。');
    if(expectedRevision!==revision)throw new MemoryError('REVISION_REQUIRED','授权状态已变化，请刷新设置再确认。');
    signal?.throwIfAborted();
    const record={version:1,enabled,epoch:randomUUID(),changedAt:clock()},token={};
    revision=record.epoch;pending=token;notify(); // synchronous deny/unregister, even before the storage await
    const job=serial.catch(()=>{}).then(async()=>{
      signal?.throwIfAborted();if(closed)throw new MemoryError('UNAVAILABLE','历史授权服务已关闭。');
      try{await table.put(KEY,record);saved=record;}
      catch{failed=true;throw new MemoryError('SAVE_FAILED','历史授权未能保存；本次运行仍关闭历史检索。请重试保存后再重启。');}
      return {message:enabled?'已开启全局历史检索。':'已关闭全局历史检索。'};
    });
    serial=job;
    return job.finally(()=>{if(pending===token){pending=null;if(saved.epoch===record.epoch)failed=false;
      else failed=true;notify();}});
  }
  return {read,matches,change,async close(){closed=true;revision=randomUUID();notify();await Promise.allSettled([serial])}};
}
