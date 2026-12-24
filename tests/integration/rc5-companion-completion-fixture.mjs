// Synthetic isolated RC.5 fixture. Never load in a normal profile.
import assert from 'node:assert/strict';
import {basename,join} from 'node:path';
import {existsSync,writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {CompanionBridge} from '../../packages/dsh-companion/src/bridge.js';
import {createVoiceOptions} from '../../packages/dsh-companion/src/voice-host.js';
export const inject=['sessionController','agents','agentPresets','llm','sessionProjections'];
export function apply(ctx){
  const home=process.env.DSH_HOME;
  if(!home||!basename(home).startsWith('vox-rc5-completion-')||process.env.VOX_COMPLETION_PROOF!=='1')throw Error('isolated only');
  const flag=k=>join(home,k), put=(k,v={})=>writeFileSync(flag(k),JSON.stringify(v));
  async function wait(k,signal){const expire=Date.now()+150000;while(!existsSync(flag(k))){if(Date.now()>expire)throw Error('fixture timeout '+k);await sleep(40,undefined,{signal})}}
  let mode='fast', delayed=false;
  const adapter={
    providerInfo:id=>({id,name:'Local completion fixture'}),listModels:async provider=>[{provider,id:'mock',name:'mock',inputModalities:['text']}],
    resolveModel:async(provider,id)=>({provider,id,name:'mock',inputModalities:['text'],contextWindow:128000}),
    async prepareCall(provider,model){return {model:await this.resolveModel(provider,model),stream:o=>adapter.stream(o)}},
    providerRetryPolicy:()=>undefined,
    async *stream(o){
      const title=o.messages?.some(m=>m.source?.kind==='dsh-session-title-llm');
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'text-delta',index:0,text:'合成'};
      if(!title&&mode==='slow'){delayed=true;put('streaming');await wait('release',o.signal)}
      if(!title&&mode==='cancel'){put('cancelling');await wait('release-cancel',o.signal)}
      yield {type:'text-delta',index:0,text:'完成'};
      yield {type:'block-end',index:0,block:{type:'text',text:'合成完成'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  };
  ctx.effect(()=>ctx.llm.registerAdapter(['vox-completion-proof'],adapter));
  async function run(){
    const names=ctx.sessionProjections.summaryKeys();
    assert.ok(names.has('voxCompanionTurnCompletion'));
    const std=new CompanionBridge(ctx,{presetId:'standard',timeoutMs:150000});
    const route={provider:'vox-completion-proof',model:'mock'},newSession=async title=>{
      const {sessionId}=await std.createConversation({unique:true,route});
      await std.ask({sessionId,text:'这是隔离测试，不是真实记忆。',waitForIdle:true});
      await ctx.sessionController.rename({sessionId,title});return sessionId;
    };
    const a=await newSession('合成后台提醒甲'),b=await newSession('合成前台提醒乙');
    const k='voxCompanionTurnCompletion';
    const cursor=id=>ctx.sessionProjections.getProjections(ctx.agents.get(id).session,[k]).values[k];
    assert.ok(cursor(a)>0&&cursor(b)>0,'missing native success cursor');
    const initial=cursor(a);put('ready',{a,b,initial});
    await wait('start');mode='slow';const success=await std.ask({sessionId:a,text:'继续本轮合成测试。',waitForIdle:true});
    mode='fast';assert.equal(success.endReason.kind,'completed');assert.ok(delayed&&cursor(a)>initial);
    const end=cursor(a);put('success',{end});
    await wait('negative');mode='cancel';
    const cancelled=std.ask({sessionId:a,text:'这是待取消的测试轮次。',waitForIdle:true});cancelled.catch(()=>{});
    await wait('cancelling');const stopping=std.cancel(a);put('release-cancel');await stopping;const ending=await cancelled;assert.notEqual(ending.endReason.kind,'completed');
    assert.equal(cursor(a),end);mode='fast';
    const vox=new CompanionBridge(ctx,{timeoutMs:15000});let spokenId;
    const voice=createVoiceOptions({async createConversation(o){const v=await vox.createConversation(o);spokenId=v.sessionId;return v},ask:(o)=>vox.ask(o)},{env:{}});
    await voice.reply({route},['合成语音输出，不启用设备'],undefined,()=>{},[],'voice');assert.equal(cursor(spokenId),-1,'spoken voice turn must not generate a second chime');
    put('finished',{passed:true,delayed,initial,end,aborted:ending.endReason.kind,voiceSuppressed:true});
  }
  const timer=setTimeout(()=>run().catch(e=>put('error',{error:String(e.stack??e)})),600);
  ctx.effect(()=>()=>clearTimeout(timer));
}
