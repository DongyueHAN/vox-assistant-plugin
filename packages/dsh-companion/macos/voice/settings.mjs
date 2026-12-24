// The isolated Mac candidate resolves all media relative to its own plugin.
import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {providerSettings} from './provider-settings.mjs';
export const LIVE='/dsh-purple-live/v1';
const encoder=['tokens.txt','encoder.int8.onnx','decoder.int8.onnx'];
const complete=(dir,files)=>files.every(f=>existsSync(join(dir,f)));
export function settings(env=process.env,{localTest=false,platform=process.platform,arch=process.arch,home=homedir(),engineRoot,duplexHome}={}){
const here=engineRoot??fileURLToPath(new URL('.',import.meta.url));
const bin=join(here,'native');
const asrDir=join(here,'asr'),vad=join(here,'silero_vad.onnx');
const kwsDir=join(here,'kws-wenetspeech');
const model=join(here,'studio/zipvoice'),ref=join(here,'studio/reference.wav');

 const own=k=>typeof env[k]==='string'&&env[k].trim()||'';
 const provider=providerSettings(own,localTest);
 const history=resolve(own('PURPLE_HISTORY_DIR')||join(home,'Library','Application Support','VoxDesk','小紫语音文字记录'));
 const text=f=>{try{return readFileSync(join(here,'studio',f),'utf8').trim()}catch{return ''}};
 const profile=text('profile.json');
 const transcript=text('reference.txt');
 const ears=join(bin,'xiaoziears');
 const sense=existsSync(join(asrDir,'model.int8.onnx'));
 const asr={native:true,role:'asr',script:ears,args:[sense?'sense':'asr',asrDir,vad]};
 const kws={native:true,role:'wake',script:ears,args:['wake',kwsDir]};
 const tts={native:true,role:'tts',script:join(bin,'xiaozitts'),args:[model,ref,transcript,profile]};
 if(platform==='darwin'&&arch==='arm64'&&own('PURPLE_MAC_REVIEWED_TTS')==='1')
   tts.reviewedMacTts=join(bin,'xiaozitts-reviewed');

 function shared(){
  if(platform!=='darwin'||arch!=='arm64')return 'platform';
  if(!complete(bin,['xiaoziears','libonnxruntime.dylib','libsherpa-onnx-c-api.dylib']))return 'asr-config';
  return '';
 }
 const asrHealth=()=>shared()||(!complete(asrDir,sense?['model.int8.onnx','tokens.txt']:encoder)||!existsSync(vad)?'asr-config':'');
 const wakeHealth=()=>shared()||(!complete(kwsDir,[...encoder,'joiner.int8.onnx','keywords.txt'])?'wake-config':'');
 function health(){
  const err=asrHealth();if(err)return err;
  if(!existsSync(tts.script)||!existsSync(ref)||!transcript||!profile||!complete(model,[...encoder,'lexicon.txt','vocos_24khz.onnx']))return 'tts-config';
  if(!localTest&&(!provider.endpoint||!provider.model||provider.deepseek&&!provider.key))return 'model-config';
  return '';
 }
 return {asr,kws,tts,duplexHome,englishWordsPath:join(model,'english-words.txt'),history,...provider,health,asrHealth,wakeHealth};
}
