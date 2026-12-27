import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDesktopPet,validPetConfig} from '../desktop-pet/host.mjs';
import protocol from '../desktop-pet/protocol.cjs';

const cfg={enabled:true,executable:'C:\\owned\\electron.exe',sha256:'a'.repeat(64)};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(options={}) {
  const events=[],commands=[],writes=[],launched=[],erased=[];
  let notify,now=1000,unsub=0;
  function launch(){
    const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();
    p.stdin.on('data',b=>writes.push(...b.toString().trim().split('\n').filter(Boolean).map(x=>JSON.parse(x))));
    p.send=m=>p.stdout.write(JSON.stringify(m)+'\n');p.kill=()=>{p.emit('close',0)};
    launched.push(p);return p;
  }
  const pet=createDesktopPet({startup:{desktopPet:cfg},
    getSnapshot:()=>({phase:'listening',active:true,sessionId:'private-id',caption:'NOT PUBLIC',micActive:true}),
    subscribeSnapshot:fn=>{notify=fn;return ()=>{unsub++;notify=null}},
    invoke:a=>commands.push(a),onVisibility:x=>events.push(x),...options},{
    platform:'win32',verify:async()=>cfg.executable,launch,allocate:async()=>'isolated-test-profile',
    forget:async p=>erased.push(p),media:()=>null,now:()=>now,pulseMs:10,staleMs:2000,bootMs:60
  });
  return {events,commands,writes,launched,erased,pet,unsub:()=>unsub,emit:v=>notify?.(v),clock:n=>{now=n}};
}

test('a runtime is explicitly enabled, absolute local Electron, and hash pinned',()=>{
  assert.equal(validPetConfig(cfg),true);
  for(const bad of [{},{enabled:false},{sha256:'wrong'},{executable:'D:\\runtime\\dsh.exe'},
    {executable:'D:\\..\\owned\\electron.exe'},{executable:'\\\\server\\electron.exe'},{executable:'https://x/electron.exe'}]){
    const c=Object.keys(bad).length?{...cfg,...bad}:bad;assert.equal(validPetConfig(c),false);
  }
  const p=createDesktopPet({startup:{}});assert.equal(p.isSupported(),false);
  return p.start().then(r=>assert.deepEqual(r,{ok:false,reason:'pet-unconfigured'}));
});

test('strict projection never transmits caption, session identity, PCM, paths, routes, errors or history',()=>{
  const s=protocol.snapshot({phase:'speaking',active:true,micActive:'yes',inputLevel:NaN,outputLevel:1.7,userSpeaking:true,
    assistantSpeaking:true,caption:'SENSITIVE',history:['SENSITIVE'],pcm:'SENSITIVE',sessionId:'SENSITIVE',turnId:'SENSITIVE',
    error:'SENSITIVE',token:'SENSITIVE',route:{secret:'SENSITIVE'}});
  assert.deepEqual(Object.keys(s).sort(),['state','active','micActive','inputLevel','outputLevel','userSpeaking','assistantSpeaking','paused','thinking','wakeEnabled'].sort());
  assert.equal(s.state,'speaking');assert.equal(s.outputLevel,1);assert.equal(s.inputLevel,0);
  assert.equal(s.micActive,false);assert.equal(s.userSpeaking&&s.assistantSpeaking,true);
  assert.doesNotMatch(JSON.stringify(s),/SENSITIVE/);assert.equal(protocol.snapshot({state:'arbitrary private text'}).state,'offline');
  for(const a of ['open-settings','open-session','start-voice','stop-voice','interrupt'])assert.equal(protocol.parseAction(a),a);
  for(const a of ['set-background','call-tool','open-url',{},'start-voice\0'])assert.equal(protocol.parseAction(a),null);
});

test('independent display bounds, lower/upper scale limits, negative-coordinate monitors',()=>{
  assert.deepEqual(protocol.placement({x:-1920,y:0,width:1920,height:1040},{x:-90,y:900},1),
    {x:-238,y:708,width:238,height:192});
  const tiny=protocol.placement({x:3200,y:-220,width:120,height:100},{x:-999,y:-888},12);
  assert.deepEqual(tiny,{x:3200,y:-220,width:120,height:100});
});

test('bounded streaming protocol handles fragmented UTF-8, multiple messages and oversized partial lines',()=>{
  const p=new PassThrough(),got=[];let failed=0;
  protocol.readLines(p,30,v=>got.push(v),()=>failed++);
  p.write('\r\n');p.write('\n');
  const b=Buffer.from('{"k":"小紫"}\n{"k":1}\n');p.write(b.subarray(0,7));p.write(b.subarray(7));
  p.write('x'.repeat(31));p.write('{}\n');assert.deepEqual(got,[{k:'小紫'},{k:1}]);assert.equal(failed,1);
});

test('one user launch, level + peer controls on fixed pipe; no automatic start/reopen even after crash',async()=>{
  const f=fixture();assert.equal(f.launched.length,0);
  const pending=f.pet.start(),same=f.pet.start();await tick();const p=f.launched[0];
  assert.equal(f.launched.length,1);assert.equal(f.pet.isVisible(),false);p.send({t:'ready'});
  assert.deepEqual(await pending,{ok:true});assert.deepEqual(await same,{ok:true});
  assert.equal(f.pet.isVisible(),true);assert.deepEqual(f.events,[true]);
  assert.deepEqual(f.writes[0].v.state,'listening');assert.doesNotMatch(JSON.stringify(f.writes),/NOT PUBLIC|private-id/);
  f.emit({state:'speaking',userSpeaking:true,assistantSpeaking:true,inputLevel:.3,outputLevel:.8});
  assert.deepEqual(f.writes.at(-1).v.outputLevel,.8);assert.deepEqual(f.writes.at(-1).v.inputLevel,.3);
  p.send({t:'action',a:'open-session'});p.send({t:'action',a:'start-voice'});p.send({t:'action',a:'stop-voice'});
  assert.deepEqual(f.commands,['open-session','stop-voice']);f.clock(1300);p.send({t:'action',a:'start-voice'});
  assert.deepEqual(f.commands.at(-1),'start-voice');p.emit('close',1);await tick();
  assert.deepEqual(f.events,[true,false]);assert.deepEqual(f.erased,['isolated-test-profile']);
  assert.equal(f.unsub(),1);assert.equal(f.pet.isVisible(),false);assert.equal(f.launched.length,1);
  f.pet.dispose();
});

test('private payloads are rejected; closing a child does not open a second child',async()=>{
  const f=fixture(),ok=f.pet.start();await tick();const p=f.launched[0];p.send({t:'ready'});await ok;
  p.send({t:'action',a:'open-settings',sessionId:'user-choice-not-allowed-here'});
  assert.deepEqual(f.commands,[]);assert.equal(f.pet.isVisible(),false);assert.deepEqual(f.events,[true,false]);
  assert.deepEqual(await f.pet.start(),{ok:false,reason:'pet-stopping'});
  p.emit('close',1);f.pet.dispose();
});

test('minimizing, wedged renderer or EOF revoke visibility independently; never auto resumes',async()=>{
  for(const reason of ['hidden','watchdog','eof']){
    const f=fixture(),ok=f.pet.start();await tick();const p=f.launched[0];p.send({t:'ready'});await ok;
    if(reason==='hidden')p.send({t:'hidden'});
    if(reason==='watchdog'){f.clock(4000);await sleep(45)}
    if(reason==='eof'){p.stdout.end();await tick()}
    assert.equal(f.pet.isVisible(),false);assert.deepEqual(f.events,[true,false]);assert.equal(f.launched.length,1);
    p.emit('close',0);f.pet.dispose();
  }
});

test('source subscription failure fails closed, rejecting controls even if the child painted',async()=>{
  const f=fixture({subscribeSnapshot(){throw Error('no owner')}}),ok=f.pet.start();await tick();
  const p=f.launched[0];p.send({t:'ready'});assert.deepEqual(await ok,{ok:false,reason:'pet-source'});
  assert.equal(f.pet.isVisible(),false);p.send({t:'action',a:'start-voice'});assert.deepEqual(f.commands,[]);p.emit('close',0);
});

test('fixed renderer has no direct audio, network, untrusted navigation, dynamic code, raw IPC, credential or record access',()=>{
  const dir=fileURLToPath(new URL('../desktop-pet/',import.meta.url));
  const [main,preload,renderer,html]=['main.cjs','preload.cjs','renderer.js','index.html'].map(s=>readFileSync(join(dir,s),'utf8'));
  assert.match(main,/setPermissionRequestHandler/);assert.match(main,/senderFrame===win\.webContents\.mainFrame/);
  assert.match(main,/sandbox:true,contextIsolation:true,nodeIntegration:false/);assert.match(main,/showInactive\(\)/);
  assert.doesNotMatch(main,/child_process|dsh\.exe|localhost|fetch\(/iu);assert.doesNotMatch(preload,/exposeInMainWorld\([^,]+,\s*ipcRenderer/);
  assert.doesNotMatch(renderer,/innerHTML|sessionId|getUserMedia|fetch\(|WebSocket|eval\(/u);assert.match(html,/connect-src 'none'/);
});

test('opted-in visible caption is bounded, one line, optional; no caption outside active voice or if disconnected',()=>{
  const v={phase:'speaking',mode:'wake',connected:true,outputVolume:.8,inputVolume:.2,petCaptionEnabled:true,
    caption:'  当前\n字幕\u202e\u2069'+'💜'.repeat(90)};
  const out=protocol.snapshot(v);
  assert.equal(out.active,true);assert.equal(out.wakeEnabled,true);assert.equal(out.outputLevel,.8);assert.equal(out.inputLevel,.2);
  assert.equal(Array.from(out.caption).length,60);assert.doesNotMatch(out.caption,/[\r\n\u202e\u2069]/u);
  for(const extra of [{petCaptionEnabled:false},{petCaptionEnabled:undefined},{connected:false},{mode:'off'},{caption:''}])
    assert.equal(Object.hasOwn(protocol.snapshot({...v,...extra}),'caption'),false);
});

test('old captions cannot follow session changes, see a closed mic, or persist from repeated volume frames',async()=>{
  const f=fixture(),starting=f.pet.start();await tick();const p=f.launched[0];p.send({t:'ready'});await starting;
  const s={state:'speaking',active:true,petCaptionEnabled:true,caption:'可见短句',sessionId:'one'};
  f.emit({...s,caption:''});f.emit(s);assert.equal(f.writes.at(-1).v.caption,'可见短句');
  f.clock(7100);f.emit(s);assert.equal(Object.hasOwn(f.writes.at(-1).v,'caption'),false);
  f.emit({...s,caption:'不同旧句'});f.emit({...s,caption:'不同旧句',sessionId:'two'});
  assert.equal(Object.hasOwn(f.writes.at(-1).v,'caption'),false);
  f.emit({...s,caption:'新的短句',sessionId:'two'});assert.equal(f.writes.at(-1).v.caption,'新的短句');
  f.emit({...s,caption:'新的短句',sessionId:'two',petCaptionEnabled:false});
  assert.equal(Object.hasOwn(f.writes.at(-1).v,'caption'),false);
  p.emit('close',0);f.pet.dispose();
});
test('private pipe is single-use, authenticated on two independent values; unsupported endpoint names fail closed',async()=>{
  const {default:link}=await import('../desktop-pet/private-link.cjs');
  const a='a'.repeat(48),b='b'.repeat(48);
  assert.equal(link.eq(a,a),true);assert.equal(link.eq(a,b),false);assert.equal(link.eq('short','short'),false);
  for(const n of ['localhost:123','\\server\pipe\something','vox-xiaozi-../etc','vox-xiaozi-'+a+'x'])
    assert.equal(link.nameOK(n),false);
  assert.equal(link.nameOK('vox-xiaozi-'+a),true);
  assert.throws(()=>link.connectParent('unknown',a,b,()=>{}),/pet-invalid-link/);
  await assert.rejects(()=>link.openChild('',()=>{}),/pet-no-parent/);
});

test('standalone presentation skin is bounded and missing art cannot report a successful decoded portrait',async()=>{
 for(const [skin,expected]of [['classic','classic'],['blob','blob'],['file:///private.png',undefined],['fish','fish'],['other',undefined]])
  assert.equal(protocol.snapshot({state:'idle',petSkin:skin}).petSkin,expected);
 const reports=[],f=fixture({onArt:s=>reports.push(s)}),starting=f.pet.start();await tick();
 const p=f.launched[0];p.send({t:'ready'});await starting;
 assert.equal(f.writes.at(-1).t,'art-none');
 p.send({t:'art-status',a:'ready'});p.send({t:'art-status',a:'ready'});
 assert.deepEqual(reports,['unavailable']);assert.equal(f.pet.isVisible(),true);assert.deepEqual(f.commands,[]);
 p.emit('close',0);f.pet.dispose();
});
