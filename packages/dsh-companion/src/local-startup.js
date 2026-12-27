import {readFileSync, lstatSync, existsSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const defaultStartupFile=fileURLToPath(new URL('../voice.local.json',import.meta.url));
const pairs={
  'portrait.webp':[36010,'bddd7fca4a36307eef592b8d9ee437f37a580011b9228c58b35ae47b944a2def'],
  'mark.webp':[45922,'b4420b2d163e36f76426b43d474003b060725d42d4e25e8b884e54d679b0707c'],
};
const cues={
  windows:[[32256,'2f3162156ecac2d23b5794156e060310ebb4cb50a3a9ef409ae757a4e7590aac'],
    [32256,'11ceeae5011eed749b7c2cc086ced209fd934c891632431bd17f203b58a7170d'],
    [50176,'b4daf8934a50e8b91f7e04bf7f91401f1d0fa6ccf56253b5fc7e07002b82daad']],
  macos:[[30720,'f7a7187d19c983b806b46f891150824590c6c97090db7829e8cb0f80ae126014'],
    [68400,'016ff9d6e1552043042777d21d6d41c7cf4df781f3a1358782c7a16659ce2d5a'],
    [44880,'e85ceb09a0a4196c5f0958b0608e8e808c923c37ac1353bceb66373972a82a4b']],
};
function localPath(value) {
  if (value===undefined || value==='') return undefined;
  if (typeof value!=='string'||!isAbsolute(value)||(process.platform==='win32'&&!/^[A-Za-z]:[\\/]/.test(value))||/^(?:[/\\]{2}|[a-z]+:\/\/)/i.test(value)||/[\x00-\x1f]/.test(value))
    throw Error('expected an absolute local path');
  return value;
}
// Nothing below is accepted from an HTTP request. Opt-in machine configuration
// can select trusted local assemblies, not arbitrary command lines or remote URLs.
export function readStartup(env=process.env, fallbackFile=defaultStartupFile) {
  const filename=localPath(env.VOX_STARTUP_CONFIG)??fallbackFile;
  let config={};
  if(env.VOX_STARTUP_CONFIG || existsSync(filename)) {
    const st=lstatSync(filename);
    if(!st.isFile()||st.size>16384)throw Error('invalid local startup file');
    config=JSON.parse(readFileSync(filename,'utf8').replace(/^\uFEFF/,''));
    if(!config||Array.isArray(config)||typeof config!=='object'||
      Object.keys(config).some(k=>!['engineRoot','renderAssets','duplexHome','speechStream','completionCue','desktopPet','fishAssets'].includes(k)))throw Error('invalid local startup keys');
  }
  const speechStream=env.VOX_SPEECH_STREAM??config.speechStream??'live';
  if(!['live','committed'].includes(speechStream))throw Error('invalid speech stream policy');
  const completionCue=config.completionCue??'bell';
  if(!['bell','wake-1','wake-2','wake-3'].includes(completionCue))throw Error('invalid completion cue');
  let desktopPet; if(config.desktopPet!==undefined){const p=config.desktopPet;if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['enabled','executable','sha256'].includes(k))||typeof p.enabled!=='boolean')throw Error('invalid desktop pet config');if(p.enabled){if(!/^[a-f0-9]{64}$/i.test(p.sha256??'')||!localPath(p.executable))throw Error('invalid desktop pet runtime');desktopPet=Object.freeze({enabled:true,executable:localPath(p.executable),sha256:p.sha256.toLowerCase()});}}
  let fishAssets,fishAssetsInvalid=false;
  if(config.fishAssets!==undefined){try{fishAssets=localPath(config.fishAssets)}catch{fishAssetsInvalid=true}}
  return Object.freeze({speechStream,completionCue,...(desktopPet?{desktopPet}:{}),...(fishAssets?{fishAssets}:{}),...(fishAssetsInvalid?{fishAssetsInvalid}:{}),engineRoot:localPath(env.VOX_ENGINE_ROOT??config.engineRoot),
    renderAssets:localPath(env.VOX_RENDER_ASSETS??config.renderAssets),
    duplexHome:localPath(env.VOX_DUPLEX_HOME??config.duplexHome)});
}
// Standalone desktop presentation needs only the pinned portrait, not cues
// or the separate application mark. Optional audio can never decide its art.
export function readOriginalPortrait(dir) {
  if(!dir)return null;
  localPath(dir);
  const file=join(dir,'portrait.webp'),[size,hash]=pairs['portrait.webp'],st=lstatSync(file);
  if(!st.isFile()||st.size!==size)throw Error('invalid local original portrait');
  const bytes=readFileSync(file);
  if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('invalid local original portrait hash');
  return 'data:image/webp;base64,'+bytes.toString('base64');
}
export function readOriginalMedia(dir,platform=process.platform==='darwin'?'macos':'windows') {
  if(!dir)return null;
  localPath(dir);
  if(!Object.hasOwn(cues,platform))throw Error('unsupported media platform');
  function pinned(name,[size,hash],subdir=''){
    const file=join(dir,subdir,name),st=lstatSync(file);
    if(!st.isFile()||st.size!==size)throw Error('invalid local original media');
    const bytes=readFileSync(file);
    if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('invalid local original media hash');
    return bytes.toString('base64');
  }
  const portrait='data:image/webp;base64,'+pinned('portrait.webp',pairs['portrait.webp']);
  const mark='data:image/webp;base64,'+pinned('mark.webp',pairs['mark.webp']);
  // Accept an offline reviewed directory (flat) or the original repository layout.
  // A shared-art-only directory is valid; never substitute another platform's cues.
  const sub=existsSync(join(dir,platform))?platform:'';
  const names=['wake-1.pcm','wake-2.pcm','wake-3.pcm'];
  const hasCues=names.some(name=>existsSync(join(dir,sub,name)));
  const wake=hasCues?names.map((name,i)=>pinned(name,cues[platform][i],sub)):[];
  return {portrait,mark,cues:wake};
}
