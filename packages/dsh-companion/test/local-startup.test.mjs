import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readStartup,readOriginalMedia,readOriginalPortrait} from '../src/local-startup.js';
import {settings as win} from '../voice/settings.mjs';
import {settings as mac} from '../macos/voice/settings.mjs';
import {createVoiceOptions} from '../src/voice-host.js';

test('local config accepts only explicit absolute assembly locations; environment overrides config without mutating it',()=>{
  const dir=mkdtempSync(join(tmpdir(),'vox-cfg-'));
  try {
    const file=join(dir,'voice.local.json');
    assert.equal(readStartup({},file).speechStream,'live');
    writeFileSync(file,JSON.stringify({engineRoot:dir,speechStream:'committed'}));
    assert.equal(readStartup({VOX_STARTUP_CONFIG:file},file).engineRoot,dir);
    assert.equal(readStartup({VOX_STARTUP_CONFIG:file,VOX_SPEECH_STREAM:'live'},file).speechStream,'live');
    for(const data of [{renderAssets:'https://example.invalid/assets'},{engineRoot:'relative'},
      {engineRoot:'//server/share'}, {program:'anything'},{speechStream:'invented'}]){
      writeFileSync(file,JSON.stringify(data));assert.throws(()=>readStartup({},file));
    }
    assert.equal(readOriginalMedia(undefined),null);
    writeFileSync(join(dir,'portrait.webp'),'not an original asset');
    assert.throws(()=>readOriginalMedia(dir,'windows'));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('both platform media configurations resolve external roots and report missing models without throwing',()=>{
  const root=join(tmpdir(),'vox-fixture-no-models');
  for(const [settings,platform,arch] of [[win,'win32','x64'],[mac,'darwin','arm64']]) {
    const c=settings({},{localTest:true,platform,arch,engineRoot:root});
    assert.ok(c.asr.script.startsWith(join(root,'native')));
    assert.equal(c.englishWordsPath,join(root,'studio','zipvoice','english-words.txt'));
    assert.equal(c.health(),'asr-config');assert.ok(c.wakeHealth());
  }
});
test('voice mode feeds live native segments without splitting supplementary characters; typed mode stays committed',async()=>{
  let live;
  const bridge={async createConversation(){return {sessionId:'test'}},async ask(opts){
    live=opts.liveSpeech; opts.onText('x\ud83d','x\ud83d');opts.onText('\ude00!','x😀!');return {text:'x😀!',endReason:{kind:'completed'}};}};
  for(const [mode,policy,want] of [['voice','live',true],['voice','committed',false],['typed','live',false]]){
    const parts=[];const options=createVoiceOptions(bridge,{env:{},startup:{speechStream:policy}});
    await options.reply({},['q'],new AbortController().signal,x=>parts.push(x),[],mode);
    assert.equal(live,want);assert.deepEqual(parts,['x','😀!']);
  }
});

test('local media uses the authenticated GET route on both platforms; reads are fixed and never automatic playback',async()=>{
  for(const sub of ['../voice/','../macos/voice/']){
    const {registerDshModelHost}=await import(sub+'dsh-route.mjs');
    const routes=new Map(),sandboxHost={register(route){routes.set(route.path,route);return ()=>{}},registerUpgrade(){return ()=>{}}};
    let reads=0;const media={portrait:'approved-a',mark:'approved-b',cues:[]};
    const host=registerDshModelHost(sandboxHost,{}, {localMedia:()=>{reads++;return media}});
    try {
      const path='/dsh-purple-live/v1/dsh/local-media',r=routes.get(path);assert.equal(r.auth,'required');
      async function hit(site,kind='owner',method='GET',url=path){
        let code,body,head;const res={writeHead(c,h){code=c;head=h},end(x){body=JSON.parse(x)}};
        await r.handler({method,url,headers:{host:'127.0.0.1:9000','sec-fetch-site':site},socket:{remoteAddress:'127.0.0.1'}},res,{principal:{kind}});
        return {code,body,head};
      }
      assert.equal((await hit('same-origin','guest')).code,403);
      assert.equal((await hit('cross-site')).code,403);
      assert.equal((await hit('same-origin','owner','POST')).code,405);
      assert.equal((await hit('same-origin','owner','GET',path+'?file=ignored')).code,403);
      assert.equal(reads,0);const ok=await hit('same-origin');assert.equal(ok.code,200);assert.deepEqual(ok.body,{media});
      assert.equal(ok.head['Cache-Control'],'no-store');assert.equal(reads,1);
    }finally{host.dispose()}
  }
});
test('mounted renderer adopts authorized portrait and cues in place, and ignores a reply after unmount',async()=>{
  const {loadLocalVoxMedia}=await import('../scripts/local-renderer.mjs');
  const {runInNewContext}=await import('node:vm');
  const image='data:image/webp;base64,QQ==',raw={portrait:image,mark:image,cues:['QQ==','Qg==','Qw==']};
  let refresh=0, url, opts;const state={window:{},location:{href:'http://localhost:9000/'},URL,dailyVoiceSocket:()=>()=>{},dailyPortraitOptions:{},bundledWakeClips:[],
    fetch:async(u,o)=>{url=u;opts=o;return {ok:true,json:async()=>({media:raw})}}};
  const fn=runInNewContext('('+loadLocalVoxMedia.toString()+')',state);
  const instance={shell:{isConnected:true},refreshAvatar(){refresh++}};
  const controller=new AbortController();await fn(instance,controller.signal);
  assert.equal(url.href,'http://localhost:9000/dsh-purple-live/v1/dsh/local-media');assert.equal(opts.credentials,'same-origin');
  assert.equal(state.dailyPortraitOptions.portraitSrc,image);assert.deepEqual(state.bundledWakeClips,raw.cues);assert.equal(refresh,1);
  controller.abort();await fn(instance,controller.signal);assert.equal(refresh,1);
});


test('standalone pet portrait independently rejects arbitrary or hash-mismatched local art',()=>{
 const dir=mkdtempSync(join(tmpdir(),'vox-pet-portrait-test-'));
 try{
  assert.equal(readOriginalPortrait(undefined),null);
  writeFileSync(join(dir,'portrait.webp'),Buffer.alloc(36010));
  assert.throws(()=>readOriginalPortrait(dir),/portrait hash/u);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
