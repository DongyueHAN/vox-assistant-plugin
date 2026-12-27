import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,realpathSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {runInNewContext} from 'node:vm';
import fishAssets from '../desktop-pet/fish-assets.cjs';
import protocol from '../desktop-pet/protocol.cjs';
import {readStartup} from '../src/local-startup.js';
const context={};runInNewContext(readFileSync(new URL('../desktop-pet/fish-motion.js',import.meta.url),'utf8'),context);
const M=context.VoxFishMotion,plain=v=>JSON.parse(JSON.stringify(v));
const pinBy=name=>fishAssets.pins.find(x=>x.name===name);
const lab=fn=>{
  const root=realpathSync(tmpdir()),dir=mkdtempSync(join(root,'vox-fish-test-'));
  try{return fn(dir)}finally{if(dirname(dir)===root&&/^vox-fish-test-[a-z0-9]{6}$/iu.test(basename(dir))&&realpathSync(dir)===dir)rmSync(dir,{recursive:true,force:false})}
};
test('explicit optional local assets never break existing voice startup if invalid; absence is neutral',()=>{
  lab(dir=>{
    const cfg=join(dir,'voice.local.json');writeFileSync(cfg,JSON.stringify({fishAssets:dir}));
    assert.equal(readStartup({},cfg).fishAssets,dir);
    writeFileSync(cfg,JSON.stringify({fishAssets:'https://untrusted.example/whale'}));
    const invalid=readStartup({},cfg);assert.equal(invalid.fishAssetsInvalid,true);assert.equal(invalid.fishAssets,undefined);assert.equal(invalid.speechStream,'live');
    assert.deepEqual(fishAssets.readFishAssets(undefined),{status:'unavailable'});
    assert.deepEqual(fishAssets.preview(dir),{status:'unavailable'});
  })
});
test('all five fixed atlases and two author-license files are required; local bytes cannot bypass size/digest',()=>{
  assert.equal(fishAssets.pins.length,7);assert.ok(pinBy('LICENSE'));assert.ok(pinBy('ASSET_LICENSE.md'));
  assert.equal(fishAssets.source.commit,'252a013daff1ec1ebe10f75379a86871592c12df');
  assert.ok(fishAssets.pins.every(p=>p.size<=fishAssets.maxFile&&/^[a-f0-9]{64}$/u.test(p.sha256)));
  assert.ok(fishAssets.pins.reduce((n,p)=>n+p.size,0)<=fishAssets.maxTotal);
  lab(dir=>{
    const pin=fishAssets.pins[0];writeFileSync(join(dir,pin.name),Buffer.alloc(pin.size));
    assert.deepEqual(fishAssets.readFishAssets(dir),{status:'invalid'});
    assert.deepEqual(fishAssets.preview(dir),{status:'invalid'});
    assert.equal(fishAssets.stageFishAssets(dir,dir),'invalid');
    assert.deepEqual(readdirSync(dir),[pin.name]);
  })
});
test('VP8L/PNG dimensions independently bounded, not derived from arbitrary filenames',()=>{
  const b=Buffer.alloc(32);Buffer.from('RIFF').copy(b,0);Buffer.from('WEBPVP8L').copy(b,8);b[20]=0x2f;b.writeUInt32LE((2048-1)|((2560-1)<<14),21);
  assert.deepEqual(fishAssets.dimensions(b,'image/webp'),[2048,2560]);b[20]=0;assert.equal(fishAssets.dimensions(b,'image/webp'),null);
  const p=Buffer.alloc(32);Buffer.from('89504e470d0a1a0a','hex').copy(p);Buffer.from('IHDR').copy(p,12);p.writeUInt32BE(1024,16);p.writeUInt32BE(512,20);
  assert.deepEqual(fishAssets.dimensions(p,'image/png'),[1024,512]);assert.equal(fishAssets.dimensions(Buffer.alloc(1),'image/png'),null);
});
test('Beta1 independently rendered actual frame indices for all key states, gallery wave and feedback',()=>{
  const pairs={idle:[0,0],listening:[0,1],thinking:[2,3],speaking:[2,3],paused:[0,3],review:[0,3],error:[3,2],starting:[1,9]};
  for(const [phase,expected]of Object.entries(pairs)){const p=M.frameFor(phase);assert.deepEqual([p.sheet,p.index],expected)}
  assert.deepEqual([M.frameFor('idle',{rest:true}).sheet,M.frameFor('idle',{rest:true}).index],[4,1]);
  assert.deepEqual([M.frameFor('idle',{gesture:'pat',gestureAge:400}).sheet,M.frameFor('idle',{gesture:'pat',gestureAge:400}).index],[3,10]);
  assert.deepEqual([M.frameFor('idle',{gesture:'wave',gestureAge:650}).sheet,M.frameFor('idle',{gesture:'wave',gestureAge:650}).index],[1,10]);
  assert.equal(M.frameFor('idle',{gesture:'wave',gestureAge:1250}).index,19);
  assert.equal(M.frameFor('idle',{gesture:'wave',gestureAge:1300}).visual,'idle');
  assert.equal(M.frameFor('speaking',{gesture:'wave',gestureAge:100}).visual,'speaking');
  assert.equal(M.frameFor('idle',{reduced:true}).sheet,4);
});
test('speaking mouth follows clamped actual output only; recovering nod at mid-phase, pause and error suppress it',()=>{
  assert.equal(M.stateOf({state:'listening',userSpeaking:true,assistantSpeaking:true}),'speaking');
  assert.equal(M.stateOf({state:'recovering',assistantSpeaking:true}),'speaking');
  assert.equal(M.stateOf({state:'speaking',paused:true}),'paused');
  assert.equal(M.stateOf({state:'rearming'}),'standby');
  assert.equal(M.frameFor('speaking',{level:0}).mouth,0);
  assert.ok(M.frameFor('speaking',{level:.45}).mouth>0);
  assert.equal(M.frameFor('speaking',{level:5}).mouth,10);
  assert.equal(M.frameFor('speaking',{level:.2,nodAge:265}).index,4);
  assert.equal(M.frameFor('speaking',{level:.2,nodAge:600}).index,3);
  assert.equal(M.frameFor('speaking',{level:.2,nodAge:265,reduced:true}).index,3);
  for(const s of ['paused','thinking','idle','error'])assert.equal(M.frameFor(s,{level:1}).mouth,0);
});
test('three skin enums never invent capture/action/history/route; unknown aliases or paths rejected',()=>{
  const state={state:'speaking',active:true,micActive:true,assistantSpeaking:true,outputLevel:.4,sessionId:'private',token:'private'};
  const {petSkin:skin1,...x}=protocol.snapshot({...state,petSkin:'classic'}),{petSkin:skin2,...y}=protocol.snapshot({...state,petSkin:'blob'}),{petSkin:skin3,...z}=protocol.snapshot({...state,petSkin:'fish'});
  assert.deepEqual([skin1,skin2,skin3],['classic','blob','fish']);assert.deepEqual(x,y);assert.deepEqual(y,z);
  assert.equal(x.sessionId,undefined);assert.equal(x.token,undefined);assert.equal(protocol.snapshot({...state,petSkin:'https://sample'}).petSkin,undefined);
  assert.equal(protocol.snapshot({state:'idle',error:'voice-error'}).state,'error');
});
test('renderer only loads exact 5 ordered bounded data images and enforces decoded dimensions',async()=>{
  const rows=fishAssets.pins.filter(x=>x.mime).map(p=>({name:p.name,w:p.w,h:p.h,uri:'data:'+p.mime+';base64,AA=='}));
  let i=0;class FakeImage{async decode(){const row=rows[i++];this.naturalWidth=row.w;this.naturalHeight=row.h}}
  assert.equal((await M.decodeSheets(rows,FakeImage)).length,5);
  await assert.rejects(()=>M.decodeSheets(rows.slice(0,4),FakeImage));
  await assert.rejects(()=>M.decodeSheets(rows.map((p,i)=>i? p:{...p,uri:'file:///private.jpg'}),FakeImage));
  class CorruptImage{async decode(){this.naturalWidth=1;this.naturalHeight=1}}
  await assert.rejects(()=>M.decodeSheets(rows,CorruptImage),/dimensions/u);
});
