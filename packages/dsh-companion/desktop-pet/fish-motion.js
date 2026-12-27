'use strict';
// Independent renderer adaptation of Beta1 assembly/pose specifications at
// VoxDesk@252a013.../assets/whale/README.md and fish-edition/beta1-build5.patch.
// Artwork: YunYueSama, https://github.com/YunYueSama/codex-deepseek-pet
// No atlas bytes in this package; this module only selects and draws frames.
(function expose(g){
 const shapes=[
   ['expressions.webp',2048,1024,4,'image/webp'],
   ['dense-wave.webp',2048,2560,4,'image/webp'],
   ['work-think.webp',2048,1024,4,'image/webp'],
   ['work-feedback.webp',2048,2048,4,'image/webp'],
   ['idle-front.png',1024,512,2,'image/png']
 ];
 const base={offline:[0,0],idle:[0,0],standby:[0,0],listening:[0,1],thinking:[2,3],
   speaking:[2,3],paused:[0,3],review:[0,3],error:[3,2],pat:[3,10],rest:[4,1],starting:[1,9]};
 const ornaments={thinking:'···',paused:'?',review:'!',error:'!',standby:'◌',pat:'♥',wave:'✦',rest:'Z ᶻ'};
 const clip=(v,max=1)=>Number.isFinite(v)?Math.min(max,Math.max(0,v)):0;
 function stateOf(v={}){
   if(v.state==='offline')return 'offline';
   if(v.state==='error'||v.state==='review')return v.state;
   if(v.paused||['ducking','interrupted','paused'].includes(v.state))return 'paused';
   if(v.assistantSpeaking||['speaking','recovering'].includes(v.state))return 'speaking';
   if(v.thinking||v.state==='thinking'||v.state==='processing')return 'thinking';
   if(['standby','rearming','wake','sleep'].includes(v.state))return 'standby';
   if(['starting','warming','mic','awoken','modelWait','cue','stopping'].includes(v.state))return 'starting';
   if(v.userSpeaking||['listening','capture','modelReady','ready'].includes(v.state))return 'listening';
   return 'idle'
 }
 function frameFor(state,{gesture='',gestureAge=0,rest=false,reduced=false,nodAge=-1,level=0}={}){
   let visual=state;
   const critical=['thinking','speaking','paused','review','error'].includes(state);
   if(!critical&&gesture==='wave'&&gestureAge>=0&&gestureAge<1300)visual='wave';
   else if(!critical&&state==='idle'&&gesture==='pat'&&gestureAge>=0&&gestureAge<1650)visual='pat';
   else if(rest&&state==='idle')visual='rest';
   let [sheet,index]=visual==='wave'?[1,reduced?9:Math.min(19,Math.floor(gestureAge/65))]:base[visual]??base.idle;
   if(reduced&&visual==='idle'){sheet=4;index=0}
   const nod=visual==='speaking'&&!reduced&&nodAge>=0&&nodAge<=530?Math.sin(Math.PI*nodAge/530):0;
   if(sheet===2&&visual==='speaking'&&nod>.55)index=4;
   return {sheet,index,visual,nod,mouth:visual==='speaking'?Math.min(10,Math.round(clip(level)*17)):0,accent:ornaments[visual]??''}
 }
 async function decodeSheets(rows,ImageType=g.Image){
   if(!Array.isArray(rows)||rows.length!==shapes.length)throw Error('fish-assets-shape');
   return Promise.all(shapes.map(async([name,w,h,cols,mime],i)=>{
     const row=rows[i];if(row?.name!==name||row.w!==w||row.h!==h||typeof row.uri!=='string'||
       row.uri.length>4*1024*1024+30||!row.uri.startsWith('data:'+mime+';base64,')||
       !/^[a-zA-Z0-9+/]+=*$/u.test(row.uri.slice(row.uri.indexOf(',')+1)))throw Error('fish-assets-shape');
     const im=new ImageType();im.src=row.uri;await im.decode();
     if(im.naturalWidth!==w||im.naturalHeight!==h)throw Error('fish-assets-dimensions');
     return {im,w,h,cols}
   }))
 }
 function animator(canvas,accent,{now=()=>g.performance.now(),raf=fn=>g.requestAnimationFrame(fn),
   caf=id=>g.cancelAnimationFrame(id),reduced=()=>g.matchMedia?.('(prefers-reduced-motion: reduce)').matches===true}={}){
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   let images=null,shown=false,handle=0,lastFrame=-Infinity,frameKey='',snapshot={state:'idle',active:false},lastChange=now(),
     gesture='',gestureAt=0,nodAt=-Infinity,level=0,tilt=0,lift=0,visual='idle';
   function waveOrPat(kind){
     if(kind==='pat'&&snapshot.active)return;
     gesture=kind;gestureAt=now()
   }
   function mouth(index,intensity){
     const amount=intensity/10;if(!amount)return;
     const cx=index===4?211:208,cy=index===4?246:244;
     ctx.save();ctx.translate(cx,cy);if(index===3)ctx.rotate(.19);
     ctx.fillStyle='#b95a60';ctx.beginPath();ctx.ellipse(0,0,5.4+2*amount,1.1+5.6*amount,0,0,2*Math.PI);ctx.fill();
     ctx.clip();ctx.fillStyle='#ff9993';ctx.beginPath();ctx.ellipse(0,2+3*amount,6,1+3*amount,0,0,2*Math.PI);ctx.fill();ctx.restore()
   }
   function paint(t){
     if(!shown||!images||!ctx)return;
     const state=stateOf(snapshot),still=reduced();
     level=state==='speaking'?level*.54+clip(snapshot.outputLevel)*.46:0;
     const plan=frameFor(state,{gesture,gestureAge:t-gestureAt,rest:!snapshot.active&&t-lastChange>90000,reduced:still,nodAge:t-nodAt,level});
     const sheet=images[plan.sheet];if(!sheet)return;
     if(visual!==plan.visual){visual=plan.visual;canvas.dataset.pose=visual}
     accent.textContent=plan.accent;
     const key=[plan.sheet,plan.index,plan.mouth].join(':');
     if(key!==frameKey){
       frameKey=key;canvas.dataset.frame=plan.sheet+':'+plan.index;canvas.dataset.mouth=String(plan.mouth);ctx.clearRect(0,0,512,512);
       const x=(plan.index%sheet.cols)*512,y=Math.floor(plan.index/sheet.cols)*512;
       ctx.drawImage(sheet.im,x,y,512,512,0,0,512,512);
       if(plan.sheet===2&&plan.mouth&&(plan.index===3||plan.index===4))mouth(plan.index,plan.mouth)
     }
     const turn=plan.visual==='listening'?-3:plan.visual==='paused'?3:plan.visual==='pat'?-5:0;
     tilt+=(turn-tilt)*.2;lift+=((plan.visual==='pat'?-4:plan.visual==='rest'?3:0)-lift)*.2;
     const w=t*.0016,y=lift+Math.sin(w)*(plan.visual==='rest'?1:2.2)+plan.nod*3-level*2;
     canvas.style.transform=still?'none':'translate('+Math.sin(w*.67)*1.3+'px,'+y+'px) rotate('+(tilt+plan.nod*1.2)+'deg)'
   }
   function tick(t){handle=0;if(!shown||!images)return;if(t-lastFrame>=30){lastFrame=t;paint(t)}handle=raf(tick)}
   function setImages(value){images=value;frameKey='';if(shown&&!handle)handle=raf(tick)}
   function show(value){
     if(shown===value)return;
     shown=value;gesture='';gestureAt=now();
     if(value){lastFrame=-Infinity;frameKey='';lastChange=now();if(!snapshot.active)waveOrPat('wave');if(images){paint(now());if(!handle)handle=raf(tick)}}
     else {if(handle)caf(handle);handle=0;canvas.style.transform='none';accent.textContent=''}
   }
   function update(v){
     const before=snapshot,old=stateOf(before);snapshot=v;
     if(stateOf(v)!==old||v.active)lastChange=now();
     if(v.state==='recovering'&&before.state!=='recovering')nodAt=now();
     else if(stateOf(v)!=='speaking')nodAt=-Infinity;
     if(v.active&&!before.active&&stateOf(v)==='starting')waveOrPat('wave')
   }
   function hit(x,y){
     if(!shown||!ctx||!images)return false;
     const r=canvas.getBoundingClientRect(),u=Math.floor((x-r.left)*512/r.width),v=Math.floor((y-r.top)*512/r.height);
     if(!r.width||!r.height||u<0||u>=512||v<0||v>=512)return false;
     try{return ctx.getImageData(u,v,1,1).data[3]>22}catch{return false}
   }
   return {setImages,show,update,hit,wave:()=>waveOrPat('wave'),pat:()=>waveOrPat('pat')}
 }
 g.VoxFishMotion=Object.freeze({stateOf,frameFor,decodeSheets,animator});
})(globalThis);
