'use strict';
const api=window.xiaozi,$=id=>document.getElementById(id),body=document.body,pet=$('pet');
const labels={offline:'未连接',idle:'待命',starting:'准备中',standby:'等待唤醒',rearming:'等待唤醒',listening:'聆听中',
  thinking:'思考中',speaking:'说话中',processing:'处理中',recovering:'继续回答',ducking:'让你先说',interrupted:'已打断',paused:'已暂停',
  error:'语音异常',review:'待确认',stopping:'正在关麦',stopped:'已关麦',ready:'就绪',sleep:'待命',modelWait:'等候模型',modelReady:'就绪',wake:'等待唤醒'};
let lastCaption='',captionTimer,desiredSkin='classic',artState='loading',fishState='unavailable',voice={state:'idle',active:false};
const fish=window.VoxFishMotion.animator($('fish-canvas'),$('fish-accent'));
function applySkin(){
  const classic=desiredSkin==='classic'&&artState==='ready',selectedFish=desiredSkin==='fish'&&fishState==='ready';
  body.dataset.skin=selectedFish?'fish':classic?'classic':'blob';
  body.classList.toggle('has-art',classic);body.classList.toggle('fish-active',selectedFish);
  $('portrait').hidden=!classic;$('fish-canvas').hidden=!selectedFish;fish.show(selectedFish);
  pet.title=desiredSkin==='fish'&&!selectedFish?'大肥鱼素材'+(fishState==='invalid'?'未通过固定校验':fishState==='decode-error'?'无法解码':'尚未配置或加载')+'，当前显示紫团子；详见小紫语音配置。':desiredSkin==='classic'&&!classic?'经典小紫立绘暂不可用，当前显示紫团子；可在 DSH 小紫语音配置查看。':'小紫 · 拖动移动，滚轮缩放，右键打开菜单';
  pet.setAttribute('aria-label',selectedFish?'大肥鱼桌宠':classic?'经典小紫桌宠':'紫团子桌宠');
  $('dock').querySelector('strong').textContent=selectedFish?'大肥鱼':'小紫';
}
function clearCaption(){const el=$('caption');el.textContent='';el.hidden=true;clearTimeout(captionTimer)}
api.view(v=>{
  voice=v;fish.update(v);desiredSkin=['classic','blob','fish'].includes(v.petSkin)?v.petSkin:'classic';applySkin();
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
api.fish(async data=>{
  if(data?.status!=='ready'){fishState=data?.status==='invalid'?'invalid':'unavailable';applySkin();api.fishStatus(fishState);return}
  try{const images=await window.VoxFishMotion.decodeSheets(data.sheets);fish.setImages(images);fishState='ready'}catch{fishState='decode-error'}
  applySkin();api.fishStatus(fishState)
});
applySkin();
api.listenPulse();
const inside=(target,e)=>!!target.closest?.('#dock')||!!target.closest?.('#pet')&&(body.dataset.skin!=='fish'||!e||fish.hit(e.clientX,e.clientY));
window.addEventListener('mousemove',e=>api.hit(inside(e.target,e)));
window.addEventListener('mouseout',e=>{if(!e.relatedTarget)api.hit(false)});
let drag=null,serial=0,dragHeartbeat;
pet.addEventListener('pointerdown',e=>{
  if(!e.isTrusted||!e.isPrimary||e.button!==0||!(e.buttons&1)||drag||!inside(e.target,e))return;
  e.preventDefault();
  try{pet.setPointerCapture(e.pointerId)}catch{return}
  drag={id:e.pointerId,token:++serial,x:e.screenX,y:e.screenY,at:performance.now(),moved:false};api.down(drag.token);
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
  if(e?.isTrusted&&e.type==='pointerup'&&body.dataset.skin==='fish'&&!voice.active&&!held.moved){if(performance.now()-held.at>420)fish.pat();else fish.wave()}
  try{if(pet.hasPointerCapture(held.id))pet.releasePointerCapture(held.id)}catch{}
}
// A hold never emits viewport deltas. Missing/cancelled pointer-up, capture
// loss, blur or zero-button move must end the lease instead of leaving it armed.
window.addEventListener('pointermove',e=>{if(drag&&e.pointerId===drag.id){if(Math.hypot(e.screenX-drag.x,e.screenY-drag.y)>=5)drag.moved=true;if(!(e.buttons&1))release(e)}},true);
window.addEventListener('pointerup',release,true);
window.addEventListener('pointercancel',release,true);
pet.addEventListener('lostpointercapture',release);
window.addEventListener('blur',()=>release());
document.addEventListener('visibilitychange',()=>{if(document.hidden)release()});
pet.addEventListener('wheel',e=>{if(!inside(e.target,e))return;e.preventDefault();if(e.deltaY)api.scale(e.deltaY<0?1:-1)},{passive:false});
$('stop').addEventListener('click',()=>api.stop());$('menu').addEventListener('click',()=>api.menu());
window.addEventListener('contextmenu',e=>{if(inside(e.target,e)){e.preventDefault();api.menu()}});
requestAnimationFrame(()=>api.painted());
