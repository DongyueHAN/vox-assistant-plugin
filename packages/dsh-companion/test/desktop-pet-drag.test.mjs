import test from 'node:test';
import assert from 'node:assert/strict';
import motion from '../desktop-pet/drag.cjs';

const primary={x:0,y:0,width:1536,height:864},
  left={x:-1280,y:-180,width:1280,height:920},
  tiny={x:1536,y:0,width:160,height:135},
  initial={x:1200,y:630,width:239,height:193},
  press={x:1250,y:675};
function fresh(){return motion.begin(1,press,initial,0)}
test('150 ms hold and 5 DIP threshold do not move on stationary, clicks or jitter, even after 15 seconds',()=>{
  const g=fresh();
  assert.equal(motion.step(g,{x:1300,y:700},149,primary,1).rect,undefined);
  assert.equal(motion.step(g,{x:1252,y:677},151,primary,1).rect,undefined);
  for(let i=0;i<1250;i++){
    const now=16*(i+1);
    if(i%15===0)g.seen=now;
    const step=motion.step(g,press,now,primary,1);
    assert.deepEqual(step,{});
  }
  assert.equal(motion.finish(g,primary,1),null);assert.equal(g.moved,false);
});
test('only actual changed absolute cursor moves fixed dimensions; no accumulation from Windows rounded bounds',()=>{
  const g=fresh(),first=motion.step(g,{x:1125,y:592},200,primary,1);
  assert.deepEqual(first.rect,{x:1075,y:547,width:238,height:192});
  for(let i=0;i<90;i++){g.seen=210+i*16;assert.deepEqual(motion.step(g,{x:1125,y:592},g.seen,primary,1),{})}
  const next=motion.step(g,{x:1127,y:590},g.seen+4,primary,1);
  assert.deepEqual(next.rect,{x:1077,y:545,width:238,height:192});
  assert.equal(motion.finish(g,primary,1).changed,false);
  assert.deepEqual(motion.finish(g,primary,1).anchor,{x:1196,y:737});
});
test('negative-coordinate display, mixed-size logical workareas and zoom preserve the intended grab displacement; release alone clips',()=>{
  const g=fresh();
  const first=motion.step(g,{x:-550,y:10},200,left,1.25);
  assert.deepEqual(first.rect,{x:-600,y:-35,width:298,height:240});
  assert.equal(motion.finish(g,left,1.25).changed,false);
  g.seen=300;
  const out=motion.step(g,{x:-1279,y:-179},310,left,1.25);
  assert.deepEqual(out.rect,{x:-1329,y:-224,width:298,height:240});
  const clamped=motion.finish(g,left,1.25);
  assert.deepEqual(clamped.rect,{x:-1280,y:-180,width:298,height:240});assert.equal(clamped.changed,true);
  g.seen=400;
  const across=motion.step(g,{x:1590,y:70},450,tiny,1.5);
  assert.deepEqual(across.rect,{x:1540,y:25,width:160,height:135});
  assert.deepEqual(motion.finish(g,tiny,1.5).rect,{x:1536,y:0,width:160,height:135});
});
test('renderer heartbeat lease expires before applying a later cursor jump',()=>{
  const g=fresh();
  assert.deepEqual(motion.step(g,{x:1700,y:990},1201,primary,1),{expired:true});
  assert.equal(g.moved,false);assert.equal(motion.finish(g,primary,1),null);
  assert.equal(motion.begin(0,press,initial,0),null);
  assert.equal(motion.begin(1,{x:NaN,y:0},initial,0),null);
});
