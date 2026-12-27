'use strict';
const api=window.xiaozi,$=id=>document.getElementById(id),body=document.body,pet=$('pet');
const labels={offline:'未连接',idle:'待命',starting:'准备中',standby:'等待唤醒',rearming:'等待唤醒',listening:'聆听中',
  thinking:'思考中',speaking:'说话中',processing:'处理中',recovering:'继续回答',ducking:'让你先说',interrupted:'已打断',paused:'已暂停',
  error:'语音异常',review:'待确认',stopping:'正在关麦',stopped:'已关麦',ready:'就绪',sleep:'待命',modelWait:'等候模型',modelReady:'就绪',wake:'等待唤醒'};
let lastCaption='',captionTimer;
function clearCaption(){const el=$('caption');el.textContent='';el.hidden=true;clearTimeout(captionTimer)}
api.view(v=>{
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
api.art(src=>{const image=$('portrait');image.onload=()=>{image.hidden=false;body.classList.add('has-art')};image.src=src});
api.listenPulse();
const inside=target=>!!target.closest?.('#pet,#dock');
window.addEventListener('mousemove',e=>api.hit(inside(e.target)));
window.addEventListener('mouseout',e=>{if(!e.relatedTarget)api.hit(false)});
let drag=null;
pet.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();drag=e.pointerId;pet.setPointerCapture(drag);api.down()});
pet.addEventListener('pointermove',()=>{if(drag!==null)api.move()});
function release(){if(drag!==null){drag=null;api.up()}}
pet.addEventListener('pointerup',release);pet.addEventListener('lostpointercapture',release);pet.addEventListener('pointercancel',release);
pet.addEventListener('wheel',e=>{e.preventDefault();if(e.deltaY)api.scale(e.deltaY<0?1:-1)},{passive:false});
$('stop').addEventListener('click',()=>api.stop());$('menu').addEventListener('click',()=>api.menu());
window.addEventListener('contextmenu',e=>{if(inside(e.target)){e.preventDefault();api.menu()}});
requestAnimationFrame(()=>api.painted());
