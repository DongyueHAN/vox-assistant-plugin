'use strict';
const api=window.xiaozi,$=id=>document.getElementById(id),body=document.body,pet=$('pet');
const labels={offline:'未连接',idle:'待命',starting:'准备中',standby:'等待唤醒',rearming:'等待唤醒',listening:'聆听中',
  thinking:'思考中',speaking:'说话中',processing:'处理中',recovering:'继续回答',ducking:'让你先说',interrupted:'已打断',paused:'已暂停',
  error:'语音异常',review:'待确认',stopping:'正在关麦',stopped:'已关麦',ready:'就绪',sleep:'待命',modelWait:'等候模型',modelReady:'就绪',wake:'等待唤醒'};
let lastCaption='',captionTimer,desiredSkin='classic',artState='loading';
function applySkin(){
  const classic=desiredSkin==='classic'&&artState==='ready';
  body.dataset.skin=classic?'classic':'blob';body.classList.toggle('has-art',classic);$('portrait').hidden=!classic;
  pet.title=desiredSkin==='classic'&&artState!=='ready'?'经典小紫立绘暂不可用，当前显示紫团子；可在 DSH 小紫语音配置查看。':'小紫 · 拖动移动，滚轮缩放，右键打开菜单';
  pet.setAttribute('aria-label',classic?'经典小紫桌宠':'紫团子桌宠');
}
function clearCaption(){const el=$('caption');el.textContent='';el.hidden=true;clearTimeout(captionTimer)}
api.view(v=>{
  desiredSkin=v.petSkin==='blob'?'blob':'classic';applySkin();
  const caption=typeof v.caption==='string'&&v.active&&v.state!=='offline'?v.caption:'';
  if(caption!==lastCaption){
    clearCaption();lastCaption=caption;
    if(caption){const el=$('caption');el.textContent=caption;el.hidden=false;captionTimer=setTimeout(clearCaption,6000)}
  }
  const mic=v.micActive===true, both=v.userSpeaking&&v.assistantSpeaking,speaking=v.assistantSpeaking===true||v.state==='speaking';
  body.dataset.mic=String(mic);body.dataset.speaking=String(speaking);
  const level=speaking?Math.max(0,Math.min(1,v.outputLevel||0)):0;
  body.classList.remove('mouth-0','mouth-1','mouth-2','mouth-3');body.classList.add('mouth-'+Math.round(level*3));
  $('state').textContent=both?'双方在说':v.paused?'已暂停':speaking?'说话中':v.thinking?'思考中':v.userSpeaking?'听你说':labels[v.state]||'待命';
  $('stop').hidden=!(mic||v.active||v.wakeEnabled);
});
api.art(src=>{
  if(typeof src!=='string'){artState='unavailable';applySkin();api.artStatus('unavailable');return}
  const image=$('portrait');
  image.onload=()=>{artState='ready';applySkin();api.artStatus('ready')};
  image.onerror=()=>{artState='decode-error';applySkin();api.artStatus('decode-error')};image.src=src
});
applySkin();
api.listenPulse();
const inside=target=>!!target.closest?.('#pet,#dock');
window.addEventListener('mousemove',e=>api.hit(inside(e.target)));
window.addEventListener('mouseout',e=>{if(!e.relatedTarget)api.hit(false)});
let drag=null,serial=0,dragHeartbeat;
pet.addEventListener('pointerdown',e=>{
  if(!e.isTrusted||!e.isPrimary||e.button!==0||!(e.buttons&1)||drag)return;
  e.preventDefault();
  try{pet.setPointerCapture(e.pointerId)}catch{return}
  drag={id:e.pointerId,token:++serial};api.down(drag.token);
  dragHeartbeat=setInterval(()=>{
    if(!drag)return;
    if(!pet.hasPointerCapture(drag.id))release();
    else api.dragAlive(drag.token);
  },250);
});
function release(e){
  if(!drag||(e&&'pointerId'in e&&e.pointerId!==drag.id))return;
  const held=drag;drag=null;clearInterval(dragHeartbeat);
  api.up(held.token);
  try{if(pet.hasPointerCapture(held.id))pet.releasePointerCapture(held.id)}catch{}
}
// A hold never emits viewport deltas. Missing/cancelled pointer-up, capture
// loss, blur or zero-button move must end the lease instead of leaving it armed.
window.addEventListener('pointermove',e=>{if(drag&&e.pointerId===drag.id&&!(e.buttons&1))release(e)},true);
window.addEventListener('pointerup',release,true);
window.addEventListener('pointercancel',release,true);
pet.addEventListener('lostpointercapture',release);
window.addEventListener('blur',()=>release());
document.addEventListener('visibilitychange',()=>{if(document.hidden)release()});
pet.addEventListener('wheel',e=>{e.preventDefault();if(e.deltaY)api.scale(e.deltaY<0?1:-1)},{passive:false});
$('stop').addEventListener('click',()=>api.stop());$('menu').addEventListener('click',()=>api.menu());
window.addEventListener('contextmenu',e=>{if(inside(e.target)){e.preventDefault();api.menu()}});
requestAnimationFrame(()=>api.painted());
