import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const LEX_SHA='a58eabdc626a5fca153f70ee0f17ca8a9aa9bf1836cb8fa4ec20f1016ba664d7';
// Replace only with the pin from a build of the matching rust source and repeat host verification.
const REVIEWED_BINARY_SHA=null; // No public reviewed executable is distributed.
const CONTEXTS=new Map([['今天有个 meeting。','en-meeting'],['我想喝杯 coffee。','en-coffee'],['Hello world。','en-greeting']]);
const dig=(f)=>createHash('sha256').update(readFileSync(f)).digest('hex');
export const mayPlanPrefix=(raw)=>typeof raw==='string'&&[...CONTEXTS.keys()].some(key=>key.startsWith(raw));

export function startReviewedMacTts(config,receive,fault,startWorker){
  if(!config?.reviewedMacTts||!REVIEWED_BINARY_SHA||config.role!=='tts'||config.native!==true||config.args?.length!==4)
    return startWorker(config,receive,fault);
  let exact=false;
  try{exact=dig(config.reviewedMacTts)===REVIEWED_BINARY_SHA&&
    dig(join(config.args[0],'lexicon.reviewed.txt'))===LEX_SHA}catch{}
  if(!exact)return startWorker(config,receive,fault);
  let ready=false,stopped=false,inner;
  function fail(){
    if(stopped)return;
    stopped=true;
    inner?.close();
    fault('tts-engine');
  }
  inner=startWorker({...config,script:config.reviewedMacTts,args:[...config.args,'--test-reviewed-english-v1']},
    e=>{
      if(stopped)return;
      if(e.t==='ready'){
        if(ready||e.testReviewedEnglishPlan!==1){fail();return}
        ready=true;
      }
      if(!ready){fail();return}
      receive(e);
    },fail);
  return {
    get pid(){return inner.pid},
    send(m){return !stopped&&ready&&inner.send(m)},
    planSpeech(text){return !stopped&&ready&&CONTEXTS.has(text)?Object.freeze({id:CONTEXTS.get(text),text}):null},
    sayPlanned(job,plan){return !stopped&&ready&&
      typeof plan?.id==='string'&&CONTEXTS.get(plan.text)===plan.id&&
      Number.isSafeInteger(job.turn)&&job.turn>0&&Number.isSafeInteger(job.piece)&&job.piece>0&&
      inner.send({t:'say-plan',v:1,plan:plan.id,text:plan.text,turn:job.turn,piece:job.piece})},
    close(){if(stopped)return;stopped=true;inner.close()}
  };
}

