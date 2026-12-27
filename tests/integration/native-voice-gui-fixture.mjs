
import {join,basename} from 'node:path';
import {writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

import {createSafeVoiceJournal} from '../../packages/dsh-companion/voice/safe-journal.mjs';
export const inject=['sessionController','agents','agentPresets','llm','sessionQuery','storageDomain','workspaceRegistry'];
export function apply(ctx){
 const home=process.env.DSH_HOME;
 if(process.env.VOX_NATIVE_GUI_PROOF!=='1'||!basename(home).startsWith('vox-native-gui-'))throw Error('isolated only');
 const adapter={
  providerInfo:id=>({id,name:'Native GUI loopback'}),
  listModels:async provider=>[{provider,id:'mock',name:'mock',inputModalities:['text']}],
  resolveModel:async(provider,id)=>({provider,id,name:'mock',inputModalities:['text'],contextWindow:128000}),
  async prepareCall(provider,model){return {model:await this.resolveModel(provider,model),stream:o=>adapter.stream(o)}},
  providerRetryPolicy:()=>undefined,
  async *stream(){yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'合成验收完成。'};yield {type:'block-end',index:0,block:{type:'text',text:'合成验收完成。'}};yield {type:'finish',reason:{kind:'stop'}}}
 };
 ctx.effect(()=>ctx.llm.registerAdapter(['vox-native-gui'],adapter));
 async function work(){

  const ids=[];
  for(const title of ['隔离语音验收甲','隔离语音验收乙']){
   const {sessionId}=await ctx.sessionController.create({agentPreset:'standard',sessionId:randomUUID()});
   const done=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{off();reject(Error('mock timeout'))},15000);const off=ctx.on('session/event',(session,event)=>{if(String(session.id)===String(sessionId)&&event.type==='turn/end'){clearTimeout(timer);off();resolve(event)}})});
   await ctx.sessionController.prompt({sessionId,requestId:randomUUID(),mode:'queue',content:[{type:'text',text:'合成GUI测试，不写长期记忆。'}]},new AbortController().signal);
   const ending=await done;if(ending.data?.reason?.kind!=='completed')throw Error('mock turn failed');
   await ctx.sessionController.rename({sessionId,title});ids.push(sessionId);
  }
  const journal=createSafeVoiceJournal(ctx);try{await journal.save({provider:'vox-native-gui',model:'mock'},{user:'合成旧记录测试',assistant:'合成旧语音答复'},'voice')}finally{await journal.close()}
  writeFileSync(join(home,'ready.json'),JSON.stringify({passed:true,ids}));
 }
 const timer=setTimeout(()=>work().catch(e=>writeFileSync(join(home,'ready.json'),JSON.stringify({passed:false,error:String(e?.message)}))),600);
 ctx.effect(()=>()=>clearTimeout(timer));
}
