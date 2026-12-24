// Read-only source fixture for the isolated RC.5 proof runner; never install in a daily profile.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import WebSocket from '../../vendor/ws/wrapper.mjs';
import {CompanionBridge} from '../../src/bridge.js';
import {createVoiceOptions} from '../../src/voice-host.js';
import {readStartup,readOriginalMedia} from '../../src/local-startup.js';
import {settings} from '../../voice/settings.mjs';
import {registerDshModelHost} from '../../voice/dsh-route.mjs';

export const inject=['sessionController','agents','agentPresets','llm'];
export function apply(ctx) {
  const home=process.env.DSH_HOME;
  if(!home||!basename(home).startsWith('vox-rc5-stream-proof-')||process.env.VOX_LOCAL_STREAM_PROOF!=='1')
    throw Error('Run only via the isolated test launcher');
  let sayStarted=false,firstSayAt,modelEndAt,modelStartAt,release;
  const answer='这是用于验证本地模型逐块朗读的第一句话。下一句还在等待模型继续生成。';
  const first=answer.slice(0,answer.indexOf('。')+2);
  const readyForTail=new Promise(r=>{release=r});
  const llm={
    providerInfo:id=>({id,name:'Local stream barrier'}),listModels:async provider=>[{provider,id:'mock',name:'mock',inputModalities:['text']}],
    resolveModel:async(provider,id)=>({provider,id,name:'mock',inputModalities:['text'],contextWindow:128000}),
    async prepareCall(provider,model){return {model:await this.resolveModel(provider,model),stream:options=>llm.stream(options)}},
    providerRetryPolicy:()=>undefined,
    async *stream(){
      yield {type:'block-start',index:0,blockType:'reasoning'};
      yield {type:'reasoning-delta',index:0,text:'HIDDEN'};
      yield {type:'block-end',index:0,block:{type:'reasoning',text:'HIDDEN'}};
      yield {type:'block-start',index:1,blockType:'text'};
      modelStartAt=performance.now();
      yield {type:'text-delta',index:1,text:first};
      let timer;
      try { await Promise.race([readyForTail,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('TTS did not receive a sentence before commit')),6000))]); }
      finally {clearTimeout(timer)}
      yield {type:'text-delta',index:1,text:answer.slice(first.length)};
      yield {type:'block-end',index:1,block:{type:'text',text:answer}};
      modelEndAt=performance.now();
      yield {type:'finish',reason:{kind:'stop'}};
    },
  };
  ctx.effect(()=>ctx.llm.registerAdapter(['vox-proof'],llm));
  const timer=setTimeout(async()=>{
    try {await run();}catch(e){writeFileSync(join(home,'proof.json'),JSON.stringify({error:String(e.stack??e)}));}
  },500);
  ctx.effect(()=>()=>clearTimeout(timer));

  async function run() {
    const startup=readStartup(),media=readOriginalMedia(startup.renderAssets);
    const native=createVoiceOptions(new CompanionBridge(ctx),{startup:{...startup,speechStream:'live'},turnMs:15000});
    const saved=[],say=[],events=[]; let signalASR;
    const config=settings({},{localTest:true,engineRoot:startup.engineRoot});
    // The dictionary is the existing local assembly. Nothing opens audio hardware:
    // the worker stub emits ASR events and two zero bytes per PCM protocol witness.
    config.health=()=>'';config.asr={role:'asr',native:true,args:['test']};config.tts={role:'tts'};
    function startWorker(worker,emit) {
      let closed=false;
      if(worker.role==='asr')signalASR=emit;
      setImmediate(()=>{if(!closed)emit({t:'ready'})});
      return {send(job){
        if(worker.role==='tts'&&job.t==='say'){
          say.push(job.text);
          if(!sayStarted){sayStarted=true;firstSayAt=performance.now();release()}
          setImmediate(()=>{if(!closed){
            emit({t:'pcm',turn:job.turn,piece:job.piece,pcm:'AAA='});
            emit({t:'done',turn:job.turn,piece:job.piece});
          }});
        }
        return true;
      },close(){closed=true}};
    }
    const server=createServer(), nonce=randomUUID();
    const host=registerDshModelHost({
      register(){return ()=>{}}, registerUpgrade({handler}){
        server.on('upgrade',(req,socket,head)=>{
          if(req.headers['x-vox-proof']!==nonce){socket.destroy();return}
          handler(req,socket,head,{principal:{kind:'owner'}});
        });return ()=>{};
      }
    },ctx.llm,{journal:{recent:async()=>[],save:async(_,row)=>saved.push(row)},
      mediaConfig:()=>config,voiceOptions:{startWorker},nativeReply:native.reply});
    let ws;
    try{
      await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
      const address='127.0.0.1:'+server.address().port;
      ws=new WebSocket('ws://'+address+'/dsh-purple-live/v1/call',{origin:'http://'+address,headers:{'x-vox-proof':nonce}});
      const send=m=>ws.send(JSON.stringify(m));
      ws.on('message',(buf,binary)=>events.push(binary?{t:'pcm'}:JSON.parse(buf)));
      ws.on('open',()=>send({t:'start',protocol:1,mode:'model',provider:'vox-proof',model:'mock',
        consent:true,memory:true,journal:true,historyScope:'voice-only-v1',history:false}));
      async function wait(t){
        const deadline=performance.now()+21000;
        while(!events.some(x=>x.t===t)){
          const bad=events.find(x=>x.t==='error'||x.t==='turn-error');
          if(bad||performance.now()>deadline||ws.readyState===3)throw Error('missing '+t+'; '+(bad?.code??'timeout/closed'));
          await sleep(10);
        }return events.find(x=>x.t===t);
      }
      await wait('ready');
      signalASR({t:'onset',senseId:1});signalASR({t:'final',senseId:1,text:'给我讲一句测试话。'});
      const out=await wait('finished');
      assert.equal(out.text,answer);assert.equal(say.join(''),answer);assert.ok(firstSayAt<=modelEndAt);
      assert.equal(saved.length,0);assert.ok(events.some(e=>e.t==='pcm'));
      const ack={t:'played',turn:out.turn,epoch:out.epoch,playbackId:out.playbackId};
      send({...ack,playbackId:0});await sleep(45);assert.equal(saved.length,0);
      send(ack);await wait('journal-saved');send(ack);await sleep(45);assert.equal(saved.length,1);
      assert.equal(saved[0].assistant,answer);assert.ok(!events.some(e=>JSON.stringify(e).includes('HIDDEN')));
      writeFileSync(join(home,'proof.json'), JSON.stringify({passed:true,platform:process.platform,
        includesPinnedArt:!!media,cues:media?.cues.length??0,ttsPieces:say.length,
        firstSayBeforeModelFinish:true,firstSayFromFirstChunkMs:Math.round(firstSayAt-modelStartAt),
        oneConfirmedJournalPair:saved.length,devicesOpened:0,model:'isolated local barrier fixture'}));
    } finally {ws?.terminate();host.dispose();server.close();}
  }
}
