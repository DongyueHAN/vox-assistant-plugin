import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {upgradeVoiceConsent,upgradeTypedNotice,nativeNotice,privateNotice} from '../scripts/legacy-consent.mjs';

for(const platform of ['windows','macos']){
  test(platform+' renderer requires renewed consent and offers a distinct private mode',()=>{
    const read=name=>readFileSync(new URL('../../../platforms/'+platform+'/arch/renderer-src/'+name,import.meta.url),'utf8');
    const source=read('20-widget-and-work-state.jsfrag');
    const adapted=upgradeVoiceConsent(source);
    assert.ok(adapted.includes("const key='voxPurple.continuousVoiceNotice.nativeSessionV2';"));
    assert.ok(!adapted.includes("const key='voxPurple.continuousVoiceNotice.voiceOnlyV1';"));
    assert.ok(!adapted.includes('localStorage.removeItem(legacyConsentKey)'));
    assert.ok(adapted.includes(nativeNotice));
    assert.ok(adapted.includes(privateNotice));
    assert.ok(adapted.includes('if(retain&&same(route,allowed))'));
    assert.ok(adapted.includes("ticket.retain?{mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1',rememberManual:ticket.remember}:{mode:'model',...route,consent:true}"));
    assert.ok(adapted.includes("retention.checked?{mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1'}:{mode:'model',...route,consent:true}"));
    assert.ok(upgradeTypedNotice(read('60-chat-delivery-and-view.jsfrag')).includes('保存到专用 DSH 原生 Session'));
  });
}
