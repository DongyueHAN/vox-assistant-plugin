// Preserve the legacy renderer and introduce an explicit choice at the native
// Session persistence boundary. Never reuse old cached voice consent.
export const nativeNotice = '原生会话模式：本句转写和最近最多三轮已确认的语音问答交给所选模型，专用 DSH Session 会保留转写、生成及可能未完整播完的文本；完整播完后才另存小紫语音记录。按已配置的记忆规则处理。不会发送音频或其他工作区数据，可能产生模型用量。';
export const privateNotice = '私有单轮模式：仅向所选模型发送本句转写，不创建本地 DSH Session、不写小紫语音记录、不使用记忆；模型服务仍按其规则处理文本，可能产生用量。不会发送音频。';
function one(text,from,to){
  if(text.split(from).length!==2)throw Error('Legacy consent adapter anchor changed: '+from.slice(0,80));
  return text.replace(from,()=>to);
}
export function upgradeVoiceConsent(text){
  let s=text;
  s=one(s,"const key='voxPurple.continuousVoiceNotice.voiceOnlyV1';","const key='voxPurple.continuousVoiceNotice.nativeSessionV2';");
  s=one(s,"try{localStorage.removeItem(legacyConsentKey)}catch{}","// Old consent keys intentionally remain untouched and cannot authorize native Session persistence.");
  s=s.replace(/(<p id="vp-manual-explainer">)[^<]*(<\/p>)/u,'$1'+nativeNotice+'$2');
  s=one(s,'const captured=pending,token={route:captured.route,remember:opt.checked};','const captured=pending,token={route:captured.route,remember:captured.retain&&opt.checked,retain:captured.retain};');
  s=one(s,'const first=opt;','const first=opt.disabled?cancelButton:opt;');
  s=one(s,'authorize(event,route,display,resume,ticket){','authorize(event,route,display,resume,ticket,retain=true){');
  s=one(s,"return {mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1',rememberManual:ticket.remember};",
    "return ticket.retain?{mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1',rememberManual:ticket.remember}:{mode:'model',...route,consent:true};");
  s=one(s,'if(same(route,allowed))return','if(retain&&same(route,allowed))return');
  s=one(s,'pending={route:{...route},source:event.currentTarget,next:resume};','pending={route:{...route},source:event.currentTarget,next:resume,retain};');
  s=one(s,"opt.checked=false;at('route').textContent=display;","opt.checked=false;opt.disabled=!retain;at('route').textContent=display;card.querySelector('#vp-manual-explainer').textContent=retain?"+JSON.stringify(nativeNotice)+":"+JSON.stringify(privateNotice)+";");
  s=one(s,"box.querySelector('.vp-actions').after(recordRow);",
    "const retainLabel=document.createElement('label');retainLabel.className='vp-manual-opt';const retention=document.createElement('input');retention.type='checkbox';retention.checked=true;retention.setAttribute('aria-label','原生会话与记忆');retainLabel.append(retention,document.createTextNode(' 原生会话与记忆（关闭为私有单轮）'));recordRow.appendChild(retainLabel);box.querySelector('.vp-actions').after(recordRow);");
  s=s.replace(/(<small id="vp-record-scope">)[^<]*(<\/small>)/u,'$1'+nativeNotice+'$2');
  s=one(s,'const manual=g.VoxPurpleManualConsent?.mount(box,settings);','const manual=g.VoxPurpleManualConsent?.mount(box,settings);retention.onchange=e=>{if(e.isTrusted){manual?.cancel();render()}};');
  s=one(s,'settings.hidden=busy;','settings.hidden=busy;retention.disabled=busy;recordRow.querySelector(\'#vp-record-scope\').textContent=retention.checked?'+JSON.stringify(nativeNotice)+':'+JSON.stringify(privateNotice)+';');
  s=one(s,"manual.authorize(event,route,display===ids?ids:display+'（'+ids+'）',resume,ticket);",
    "manual.authorize(event,route,display===ids?ids:display+'（'+ids+'）',resume,ticket,retention.checked);");
  s=one(s,"manual?.cancel();save(route);\n      return {mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1'};",
    "manual?.cancel();save(route);\n      return retention.checked?{mode:'model',...route,consent:true,memory:true,journal:true,historyScope:'voice-only-v1'}:{mode:'model',...route,consent:true};");
  return s;
}
export function upgradeTypedNotice(text) {
  return one(text,'待办、进度与日报只在本机查询。普通文字聊天发送本句和同一模型最近最多 3 轮文字问答，不带语音记录，可能产生模型用量。',
    '待办、进度与日报只在本机查询。普通文字聊天发送本句和同一模型最近最多三轮已确认的文字问答，保存到专用 DSH 原生 Session，并保留小紫确认回执，不带语音记录。可能产生模型用量。');
}
