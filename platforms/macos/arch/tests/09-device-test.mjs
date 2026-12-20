import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../plugin/lib/client.js',import.meta.url),'utf8');
const ix=source.indexOf('function watchPurpleMedia('), end=source.indexOf('\n}\n',ix)+3;
const build=vm.runInNewContext('('+source.slice(ix,end)+')',{setTimeout,clearTimeout,setInterval,clearInterval});
function setup(wake=false) {
  let now=0,active=true,out=[],release;
  const permissions=new EventTarget();permissions.state='granted';
  const media=new EventTarget();let available=[{kind:'audioinput',deviceId:'synthetic'}];
  media.enumerateDevices=async()=>available;
  const audio=new EventTarget();audio.state='running';
  const track=new EventTarget();track.getSettings=()=>({deviceId:'synthetic'});
  release=build({current:()=>active,stop(message){out.push(message);active=false;release()},track,audio,media,
    permissions:{query:async()=>permissions},wake,wall:()=>now,mono:()=>now});
  return {out,release,permissions,media,track,audio,gap:()=>now=8200,unplug:()=>{available=[];media.dispatchEvent(new Event('devicechange'))}};
}
const tick=()=>new Promise(r=>setImmediate(r));
const direct=setup();await tick();direct.permissions.state='prompt';direct.permissions.dispatchEvent(new Event('change'));
assert.match(direct.out[0],/权限已撤销/);assert.equal(direct.release.fresh(),false);
const wake=setup(true);wake.track.dispatchEvent(new Event('mute'));assert.match(wake.out[0],/唤醒已关闭/);
const sleep=setup();sleep.gap();assert.equal(sleep.release.fresh(),false);assert.match(sleep.out[0],/休眠/);
const removed=setup();removed.unplug();await tick();assert.match(removed.out[0],/断开/);
const stale=setup();stale.release();await tick();stale.permissions.state='denied';stale.permissions.dispatchEvent(new Event('change'));assert.deepEqual(stale.out,[]);
console.log('PASS: manual permission revoke, armed mute, wake-after-suspend audio fence, disconnected device, stale callback');
