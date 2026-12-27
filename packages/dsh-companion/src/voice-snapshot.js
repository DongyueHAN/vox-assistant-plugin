/** Transport-independent, owner-local, minimal voice control state.
 * Never store audio, transcripts, routes, prompts or model/tool payloads.
 * A semantic transition publishes atomically now; level-only updates coalesce.
 */
export const VOICE_LEVEL_INTERVAL_MS=100;
const enumFields={
  mode:['off','manual','wake'],wake:['off','arming','standby','warming','dialogue','rearming'],
  duplex:['classic','natural'],phase:['off','starting','standby','listening','thinking','speaking','paused','error']
};
const boolFields=['connected','micActive','userSpeaking','assistantSpeaking','thinking','paused'];
const idFields=['turn','captureId','playbackId'];
const levelFields=['inputVolume','outputVolume'];
const strId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,160}$/u.test(value)?value:null;
const level=value=>typeof value==='number'&&Number.isFinite(value)?Math.max(0,Math.min(1,value)):0;
export const initialVoiceSnapshot=()=>({
  revision:0,phase:'off',mode:'off',wake:'off',duplex:'classic',connected:false,epoch:null,turn:0,captureId:0,
  playbackId:0,sessionId:null,micActive:false,userSpeaking:false,assistantSpeaking:false,thinking:false,paused:false,
  inputVolume:0,outputVolume:0,error:null
});
export function createVoiceSnapshot({interval=VOICE_LEVEL_INTERVAL_MS,clock=()=>performance.now()}={}){
  let published=Object.freeze(initialVoiceSnapshot()),next=published,timer,when=-Infinity,disposed=false;
  const listeners=new Set();
  function flush(){
    clearTimeout(timer);timer=null;
    if(disposed||Object.keys(next).every(k=>k==='revision'||next[k]===published[k]))return;
    published=Object.freeze({...next,revision:published.revision+1});next=published;when=clock();
    for(const fn of [...listeners]){try{fn(published)}catch{}}
  }
  function update(patch){
    if(disposed)return;
    const state={...next};
    for(const key of boolFields)if(Object.hasOwn(patch,key))state[key]=patch[key]===true;
    for(const key of idFields)if(Object.hasOwn(patch,key))state[key]=Number.isSafeInteger(patch[key])&&patch[key]>=0?patch[key]:0;
    for(const [key,values]of Object.entries(enumFields))if(Object.hasOwn(patch,key)&&values.includes(patch[key]))state[key]=patch[key];
    for(const key of levelFields)if(Object.hasOwn(patch,key))state[key]=level(patch[key]);
    for(const key of ['epoch','sessionId','error'])if(Object.hasOwn(patch,key))state[key]=strId(patch[key]);
    if(!state.connected){
      Object.assign(state,{...initialVoiceSnapshot(),revision:state.revision,error:state.error,phase:state.error?'error':'off'});
    }else{
      if(!state.micActive){state.inputVolume=0;state.userSpeaking=false}
      if(!state.assistantSpeaking||state.paused)state.outputVolume=0;
    }
    next=state;
    if(Object.keys(state).some(k=>k!=='revision'&&!levelFields.includes(k)&&state[k]!==published[k]))return flush();
    if(Object.keys(state).every(k=>k==='revision'||state[k]===published[k]))return;
    const delay=Math.max(0,interval-(clock()-when));
    if(!delay)return flush();
    if(!timer){timer=setTimeout(flush,delay);timer.unref?.()}
  }
  return {read:()=>published,update,subscribe(fn){
    if(disposed||typeof fn!=='function')return()=>{};
    listeners.add(fn);try{fn(published)}catch{}return()=>listeners.delete(fn);
  },dispose(){if(disposed)return;update({connected:false,error:null});disposed=true;clearTimeout(timer);listeners.clear()}};
}
export function pcmInputVolume(bytes){
  if(!bytes?.length||bytes.length%2)return 0;
  let sum=0;for(let i=0;i<bytes.length;i+=2){const n=bytes.readInt16LE(i)/32768;sum+=n*n}
  return Math.min(1,Math.sqrt(sum/(bytes.length/2)));
}
