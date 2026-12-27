// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {acquire,verifyBlob,sha256,directPath,atomicJson} from './setup-core.mjs';
import {WORKER_RELEASE,verifyReleasedWorkerFiles} from './setup-worker-release-pin.mjs';
const base=path.dirname(fileURLToPath(import.meta.url));
const sup=JSON.parse(fs.readFileSync(path.join(base,'win-source-input-pins.json'),'utf8'));
const gh='https://github.com/k2-fsa/sherpa-onnx/releases/download/';
const raw='https://raw.githubusercontent.com/DongyueHAN/vox-assistant-plugin/00cf91dfeaf7419e1b2f0fc19965a831906ced17/';
const pin=(id,url,bytes,sha256,license,slot)=>({id,url,bytes,sha256,license,slot});
export const classicPins=[
 pin('sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl','https://files.pythonhosted.org/packages/86/60/267823e104a5856b38601784ae6ca388cd00f219b49c8e78de380ceb63b0/sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl',17216593,'798ba3803b6461bac9eca5a7f3927f04e7a54173155e3f0479e6abd89bb4bc59','Apache-2.0; ORT MIT'),
 pin('sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',gh+'asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',163002883,'7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e','Vendor model license supplied inside archive'),
 pin('sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2',gh+'tts-models/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2',109162785,'77219c8b40f4ee8d73a7f902305ff6c1128ef9b54461c41b4ca6ed890b6c2803','CC-BY-NC model weights'),
 pin('vocos_24khz.onnx',gh+'vocoder-models/vocos_24khz.onnx',54157409,'bcb3b970e384161c4d634f0bb9e999ff1c471b34c9bc0b1049a5014065ed3cc0','ZipVoice distribution terms apply','studio/zipvoice/vocos_24khz.onnx'),
 pin('silero_vad.onnx',sup.silero.url,sup.silero.bytes,sup.silero.sha256,'MIT','silero_vad.onnx'),
 ...sup.kws.files.map(x=>pin(x.original,x.url,x.bytes,x.sha256,'Apache-2.0',x.slot.slice(6))),
 pin('kws-LICENSE','https://www.apache.org/licenses/LICENSE-2.0.txt',11358,'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30','Apache-2.0','kws-wenetspeech/LICENSE'),
 ...sup.cmudict.files.map((x,i)=>pin(x.localName,x.url,[3618488,1754][i],x.sha256,'CMUdict BSD-style')),
 pin('reference.wav',raw+'assets/macos-voice/reference.wav',234284,'55cdd36babcb641c99840f9ddfe44aeb5f8b9eaf8834dfb6570d67642690887b','Project public reference; repository GPL-3.0, voice rights review before public redistribution','studio/reference.wav'),
 pin('reference.txt',raw+'assets/macos-voice/reference.txt',75,'ab910f239b2cd3c6d99a4c0a1623ca507583fe0589f8ed72660419e2d670610d','Project public reference','studio/reference.txt'),
 pin('profile.json',raw+'assets/macos-voice/profile.json',107,'03b3d640354f83b76b758b0cf8e5d28464598bb7b218bfac358a146336acc046','Project public reference','studio/profile.json'),
 pin('project-reference-LICENSE',raw+'LICENSE',35149,'3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986','GPL-3.0','studio/reference-LICENSE.txt'),
 pin('silero-LICENSE','https://raw.githubusercontent.com/snakers4/silero-vad/'+sup.silero.ref+'/LICENSE',1075,'2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b','MIT','licenses/silero-LICENSE.txt')
];
const rows=[
 ['asr/LICENSE',71,'221c6df10b0931a5629adad671ea48fb7747e034c414b6d2bfa275bc3dd4ea17'],
 ['asr/README.md',104,'763991a00edaea534ab36bf1b7cf89e61e911666dcfabbba71f91f9f7c593a63'],
 ['asr/model.int8.onnx',239233841,'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'],
 ['asr/tokens.txt',315894,'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'],
 ['native/onnxruntime.dll',17799168,'7f66f939a881baf4f46a2216496798edf4a1429878b646d12674aa62f27d8a25'],
 ['native/sherpa-onnx-c-api.dll',4795392,'7e68a48e07aec932f19193e9a6e11edf3b7de6ee80b5275c61ae2e1a59df99f6'],
 ['studio/zipvoice/CMUdict-LICENSE.txt',1754,'bd4ce8e44170a5f9f481310ca85c51de3c4f851a65e679b40e603b143bd3542a'],
 ['studio/zipvoice/decoder.int8.onnx',124657100,'3cc2e08a96610d7ea1b227398e97cdbbe0414499741d3aec0b8113db2a2ab251'],
 ['studio/zipvoice/encoder.int8.onnx',5570211,'f2de9a761a85e5ddd125dee6e05bad1c7ee92c11b83b4d775dab216a6aa41379'],
 ['studio/zipvoice/english-words.txt',1168865,'86b32ddc7453ce3bac6e0ec9c02535d09c2fb7f06ff3ace37ec472e87a7c6a31'],
 ['studio/zipvoice/lexicon.txt',5678616,'dbfb9e22c3ce4d523c23321130bd1984ee09e952d91891d38193173b4a57d7e1'],
 ['studio/zipvoice/tokens.txt',2570,'ce98c1afc5f7a20c2484dffdd68a1fff0a4a2cc707328833750c4476c37cdbda'],
 ['kws-wenetspeech/keywords.txt',38,'52dfc4a49cdc9e7123a5019357e604986c079b0aab50db0262b9e845aba5795e']
];
export const classicFiles=[...rows.map(([id,bytes,sha256])=>({id,bytes,sha256})),...classicPins.filter(x=>x.slot).map(x=>({...x,id:x.slot}))];
function ensure(v,message){if(!v)throw Error(message)}
function readJson(file){const x=fs.lstatSync(directPath(file));ensure(x.isFile()&&x.nlink===1&&x.size<256*1024,'Invalid classic receipt');return JSON.parse(fs.readFileSync(file,'utf8'))}
function run(exe,args){const r=spawnSync(exe,args,{cwd:base,windowsHide:true,encoding:'utf8',maxBuffer:1024*1024,timeout:15*60*1000});if(r.error||r.status!==0)throw Error('Classic resource process failed: '+(r.error?.message??r.stderr??r.status));}
function sourceHashes(){const src=path.join(base,'../..','packages/dsh-companion/native');return Object.fromEntries(['Cargo.lock','Cargo.toml','bridge.c','build.rs','numbers.json','src/audio.rs','src/ears.rs','src/main.rs','src/numbers.rs','src/review.rs','src/sense.rs'].map(n=>[n,fs.readFileSync(path.join(src,n),'utf8').replace(/\r\n/g,'\n')]))}
async function verifyWorker(engineRoot,receipt){
 const official=receipt.workerZipSha256===WORKER_RELEASE.sha256;
 if(official)await verifyReleasedWorkerFiles(engineRoot);
 const wr=readJson(path.join(engineRoot,'native/worker-receipt.json'));
 ensure(wr.format===1&&wr.platform==='win-x64'&&(official?wr.kind==='compiled':['compiled','imported-lab-only'].includes(wr.kind)),'Invalid worker provenance');
 const {createHash}=await import('node:crypto');
 const sources=sourceHashes();
 ensure(Object.keys(wr.source??{}).length===Object.keys(sources).length&&Object.entries(sources).every(([n,s])=>wr.source[n]===createHash('sha256').update(s).digest('hex')),'Native source changed');
 for(const id of ['xiaoziears.exe','xiaozitts.exe'])await verifyBlob(path.join(engineRoot,'native',id),{id,...wr.files[id]});
 ensure(await sha256(path.join(engineRoot,'native/worker-receipt.json'))===receipt.workerReceipt,'Worker receipt hash mismatch');
 return wr;
}

function smokeEngine(engineRoot){
 const systemRoot=process.env.SystemRoot;
 ensure(systemRoot,'Windows system root unavailable');
 ensure(fs.existsSync(path.join(systemRoot,'System32','vcruntime140.dll')),'Compatible Microsoft Visual C++ x64 runtime is required (VCRUNTIME140.dll); see https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist. No global runtime is installed by VoxSetup.');
 const env={SystemRoot:systemRoot,WINDIR:process.env.WINDIR??systemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,PATH:path.join(systemRoot,'System32'),OMP_NUM_THREADS:'2'};
 const call=(name,args,input='')=>{
  const r=spawnSync(path.join(engineRoot,'native',name+'.exe'),args,{cwd:engineRoot,env,input,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024,timeout:180000});
  ensure(!r.error&&r.status===0,'Classic native '+name+' smoke failed: '+(r.error?.message??String(r.status)));
  const result=r.stdout.split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x));
  ensure(result.some(x=>x.t==='ready')&&!result.some(x=>x.t==='error'),'Classic native '+name+' did not initialize');
  return result;
 };
 call('xiaoziears',['sense','asr','silero_vad.onnx']);
 call('xiaoziears',['wake','kws-wenetspeech']);
 const profile=fs.readFileSync(path.join(engineRoot,'studio/profile.json'),'utf8').trim(), transcript=fs.readFileSync(path.join(engineRoot,'studio/reference.txt'),'utf8').trim();
 const events=call('xiaozitts',['studio/zipvoice','studio/reference.wav',transcript,profile],JSON.stringify({t:'say',turn:1,piece:1,text:'你好。'})+'\n');
 const pcmBytes=events.filter(x=>x.t==='pcm'&&x.turn===1&&x.piece===1).reduce((n,x)=>n+Buffer.from(x.pcm,'base64').length,0);
 ensure(pcmBytes>12000&&events.some(x=>x.t==='done'&&x.turn===1&&x.piece===1&&!x.aborted),'Classic TTS did not synthesize test PCM');
 return {senseReady:true,wakeReady:true,ttsPcmBytes:pcmBytes,microphone:false,speaker:false};
}
export async function smokeClassic({root,workerSha256,allowImportedLabWorker=false}){
 return await checkClassic({root,workerSha256,allowImportedLabWorker});
}

export async function checkClassic({root,workerSha256,smoke=true,allowImportedLabWorker=false}){
 const engineRoot=directPath(path.join(root,'classic'));
 const receipt=readJson(path.join(engineRoot,'classic-receipt.json'));
 ensure(receipt.format===1&&receipt.kind==='vox-classic'&&receipt.acceptedNonCommercial===true&&/^[a-f0-9]{64}$/.test(receipt.workerZipSha256),'Invalid classic setup receipt');
 if(workerSha256)ensure(receipt.workerZipSha256===workerSha256.toLowerCase(),'Different worker archive requested');
 for(const p of classicFiles)await verifyBlob(path.join(engineRoot,p.id),p);
 const worker=await verifyWorker(engineRoot,receipt);
 // A check of an explicitly reviewed developer lab may hash files, but must
 // never start those workers until the explicit developer exception is present.
 if(smoke)ensure(worker.kind!=='imported-lab-only'||allowImportedLabWorker===true,'Imported historical lab worker requires explicit -AllowImportedLabWorker and reviewed local ZIP/SHA');
 return {engineRoot,workerKind:worker.kind,workerZipSha256:receipt.workerZipSha256,verifiedFiles:classicFiles.length+3,...(smoke?{smoke:smokeEngine(engineRoot)}:{})};
}
export async function provisionClassic({root,cache,offline=false,acceptZipVoiceLicense=false,workerZip,workerSha256,python,repair=false,signal,allowImportedLabWorker=false}){
 ensure(acceptZipVoiceLicense===true,'Explicit noncommercial model acceptance is required; read https://huggingface.co/k2-fsa/ZipVoice#4-license');
 root=directPath(root);
 const target=path.join(root,'classic');
 let existing;
 try{existing=await checkClassic({root,workerSha256,smoke:false})}catch(e){if(fs.existsSync(target)){const receipt=readJson(path.join(target,'classic-receipt.json'));ensure(receipt.kind==='vox-classic'&&receipt.format===1,'Unowned classic resource directory');if(!repair)throw e;}}
 if(existing){ensure(existing.workerKind!=='imported-lab-only'||allowImportedLabWorker===true,'Imported lab worker requires explicit developer-test acknowledgement');return {...existing,smoke:smokeEngine(existing.engineRoot)}}
 ensure(typeof python==='string'&&fs.existsSync(directPath(python)),'Use explicit setup-owned portable Python');
 if(!workerZip&&workerSha256?.toLowerCase()===WORKER_RELEASE.sha256)workerZip=await acquire(WORKER_RELEASE,{cache,offline,signal});
 ensure(workerZip&&/^[a-f0-9]{64}$/i.test(workerSha256??''),'Supply a reviewed local worker ZIP and independent SHA-256, or use the fixed release default');
 workerZip=directPath(workerZip);
 if(workerSha256.toLowerCase()===WORKER_RELEASE.sha256)await verifyBlob(workerZip,WORKER_RELEASE);
 else ensure(fs.statSync(workerZip).size<40*1024**2&&await sha256(workerZip)===workerSha256.toLowerCase(),'Native worker ZIP digest mismatch');
 const stage=path.join(root,'.classic-stage-'+randomUUID()), downloads=stage+'-downloads';
 fs.mkdirSync(downloads,{recursive:false});
 for(const p of classicPins){const blob=await acquire(p,{cache,offline,signal});fs.copyFileSync(blob,path.join(downloads,p.id),fs.constants.COPYFILE_EXCL);}
 // Revalidate immediately before handing bytes to the selective extractor.
 for(const p of classicPins)await verifyBlob(path.join(downloads,p.id),p);
 ensure(await sha256(workerZip)===workerSha256.toLowerCase(),'Native worker ZIP changed during provisioning');
 run(python,['-I','-B',path.join(base,'setup-classic-extract.py'),stage,downloads,workerZip]);
 for(const p of classicPins.filter(x=>x.slot)){const dest=path.join(stage,p.slot);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(downloads,p.id),dest,fs.constants.COPYFILE_EXCL);}
 const z=path.join(stage,'studio/zipvoice'), zbase=path.join(stage,'zip-base');fs.mkdirSync(z,{recursive:true});
 for(const n of ['encoder.int8.onnx','decoder.int8.onnx','tokens.txt'])fs.copyFileSync(path.join(zbase,n),path.join(z,n),fs.constants.COPYFILE_EXCL);
 run(process.execPath,[path.join(base,'../../platforms/windows/build-english.mjs'),path.join(downloads,'cmu-cmudict.dict'),path.join(downloads,'cmu-LICENSE'),zbase,z]);
 // Fixed project-authored wake-keyword tokens, not recorded speech.
 const keyword='x iǎo z ǐ x iǎo z ǐ @小紫小紫\n';
 const tokens=new Set(fs.readFileSync(path.join(stage,'kws-wenetspeech/tokens.txt'),'utf8').split(/\r?\n/).map(s=>s.trim().split(/\s+/)[0]));
 ensure(keyword.trim().split(' ').slice(0,8).every(t=>tokens.has(t)),'Wake tokens not in official model');
 fs.writeFileSync(path.join(stage,'kws-wenetspeech/keywords.txt'),keyword,{flag:'wx'});
 for(const p of classicFiles)await verifyBlob(path.join(stage,p.id),p);
 const rec={format:1,kind:'vox-classic',acceptedNonCommercial:true,workerZipSha256:workerSha256.toLowerCase(),workerReceipt:await sha256(path.join(stage,'native/worker-receipt.json'))};
 const worker=await verifyWorker(stage,rec);
 ensure(worker.kind!=='imported-lab-only'||allowImportedLabWorker===true,'Imported lab worker requires explicit developer-test acknowledgement');
 rec.smoke=smokeEngine(stage);
 atomicJson(path.join(stage,'classic-receipt.json'),rec);
 // Scratch stage contains only our four exact intermediate files. Remove by
 // known literal paths (no recursive deletion), preserving downloads as evidence.
 for(const n of ['encoder.int8.onnx','decoder.int8.onnx','tokens.txt','lexicon.txt'])fs.unlinkSync(path.join(zbase,n));fs.rmdirSync(zbase);
 for(const p of classicPins)fs.unlinkSync(path.join(downloads,p.id));fs.rmdirSync(downloads);
 let previous;
 if(fs.existsSync(target)){previous=target+'.previous-'+randomUUID();fs.renameSync(target,previous)}
 try{fs.renameSync(stage,target)}catch(e){if(previous&&!fs.existsSync(target))fs.renameSync(previous,target);throw e}
 return {...await checkClassic({root,workerSha256,smoke:false}),smoke:rec.smoke};
}
