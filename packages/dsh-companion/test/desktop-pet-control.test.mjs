
import {test} from 'node:test';import assert from 'node:assert/strict';
import {desktopSnapshot} from '../src/desktop-pet-control.js';
const base={state:'speaking',active:true,micActive:true,userSpeaking:true,assistantSpeaking:true,thinking:false,paused:false,wakeEnabled:false,inputLevel:.3,outputLevel:.6,turnId:5,sessionId:'session-abc',error:null};
test('owner pet view is bounded, excludes arbitrary extras and requires current caption opt-in',()=>{
 const clean=desktopSnapshot({...base,rawPCM:[0,1],secret:'never',history:['old'],caption:'unapproved text',provider:'never'});
 assert.equal(clean.userSpeaking,true);assert.equal(clean.assistantSpeaking,true);assert.equal(clean.inputLevel,.3);
 assert.equal(clean.outputLevel,.6);for(const k of ['rawPCM','secret','history','caption','provider'])assert.equal(Object.hasOwn(clean,k),false);
 const cap=desktopSnapshot({...base,petCaptionEnabled:true,caption:'水'.repeat(100)+'\nnever'});
 assert.equal(cap.caption,'水'.repeat(60));
 assert.equal(desktopSnapshot({...base,petCaptionEnabled:true,assistantSpeaking:false,caption:'old'}).caption,undefined);
 assert.equal(desktopSnapshot({...base,outputLevel:2}),null);
});
test('inactive capture and playback zero their real volume independently',()=>{
 const clean=desktopSnapshot({...base,micActive:false,assistantSpeaking:false});
 assert.equal(clean.inputLevel,0);assert.equal(clean.outputLevel,0);
});


test('pet skin is a presentation-only enum, never a file, URL, object or authorization change',()=>{
 const a=desktopSnapshot({...base,petSkin:'classic'}),b=desktopSnapshot({...base,petSkin:'blob'}),f=desktopSnapshot({...base,petSkin:'fish'});
 assert.equal(a.petSkin,'classic');assert.equal(b.petSkin,'blob');assert.equal(f.petSkin,'fish');
 const {petSkin:_,...classic}=a,{petSkin:__,...blob}=b,{petSkin:___,...fish}=f;assert.deepEqual(classic,blob);assert.deepEqual(blob,fish);
 for(const skin of ['C:\\private\\x.webp','data:image/webp;base64,AA','arbitrary-fish',{path:'x'},null])
  assert.equal(Object.hasOwn(desktopSnapshot({...base,petSkin:skin}),'petSkin'),false);
});
