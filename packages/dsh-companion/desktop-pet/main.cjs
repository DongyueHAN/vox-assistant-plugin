'use strict';
// Xiaozi desktop presentation, adapted from VoxDesk fish-edition/build5, GPL-3.0.
// No access to or launch of a DSH binary; no microphone, socket, tools or model.
const {app,BrowserWindow,Menu,screen,ipcMain,session}=require('electron');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const {readLines,placement,parseAction,snapshot}=require('./protocol.cjs');
const {openChild}=require('./private-link.cjs');
const motion=require('./drag.cjs');
const fishAssets=require('./fish-assets.cjs');
const {performance:dragClock}=require('node:perf_hooks');
let launchNonce=process.env.VOX_PET_LAUNCH_NONCE;delete process.env.VOX_PET_LAUNCH_NONCE;
const html=path.join(__dirname,'index.html'), page=pathToFileURL(html).href;
let win,drag,anchor=null,scale=1,ready=false,shutting=false,lastPing=Date.now(),current=snapshot(),
  artwork=null,fishLocal=false,hitbox=true,gestureTimer,watchdog,lastGesture=0,layoutPending=false;
function write(msg){if(!shutting&&process.stdout.writable)process.stdout.write(JSON.stringify(msg)+'\n')}
function quit(){if(shutting)return;shutting=true;clearInterval(gestureTimer);clearInterval(watchdog);app.quit()}
function hidden(){if(ready)write({t:'hidden'});ready=false;quit()}
function alive(){return win&&!win.isDestroyed()}
function visible(){return alive()&&win.isVisible()&&!win.isMinimized()}
function send(k,v){if(alive()&&!win.webContents.isDestroyed())win.webContents.send(k,v)}
function samePage(value,expected){try{return new URL(value).href===expected}catch{return false}}
function valid(e){return alive()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&samePage(e.senderFrame.url,page)}
function action(a){
  if(visible()&&ready&&parseAction(a))write({t:'action',a});
}
function layout(){
  if(!alive())return;
  const work=(anchor?screen.getDisplayNearestPoint(anchor):screen.getPrimaryDisplay()).workArea;
  win.setBounds(placement(work,anchor,scale));win.webContents.setZoomFactor(scale);
}
function menu(){
  if(!visible()||!ready)return;
  Menu.buildFromTemplate([
    {label:'DSH 设置：小紫语音配置',click:()=>action('open-settings')},
    {label:'回到绑定会话',click:()=>action('open-session')},
    {type:'separator'},
    {label:'在 DSH 中开启语音…',enabled:!current.micActive&&!current.active,click:()=>action('start-voice')},
    {label:'关闭麦克风',click:()=>action('stop-voice')},
    {label:'打断当前语音回答',enabled:current.active||current.assistantSpeaking,click:()=>action('interrupt')},
    {type:'separator'},
    {label:'桌宠大小',submenu:[.75,1,1.25,1.5].map(n=>({label:Math.round(n*100)+'%',type:'radio',checked:Math.abs(scale-n)<.01,click(){scale=n;layout()}}))},
    {label:'回到主屏右下角',click(){anchor=null;layout()}},
    {label:'收起桌宠并停止拾音',click:hidden}
  ]).popup({window:win});
}
function hit(on){if(hitbox!==on){hitbox=on;win.setIgnoreMouseEvents(!on,{forward:true})}}
function release(){
  if(!drag)return;
  clearInterval(gestureTimer);gestureTimer=null;
  const ending=drag;drag=null;
  if(!alive())return;
  const target=ending.target;
  const work=screen.getDisplayNearestPoint(ending.lastCursor??{x:target.x,y:target.y}).workArea;
  const result=motion.finish(ending,work,scale);
  if(result){anchor=result.anchor;if(result.changed)win.setBounds(result.rect)}
  else if(layoutPending)layout();
  layoutPending=false;
}
function tickDrag(){
  if(!drag||!visible())return release();
  const cursor=screen.getCursorScreenPoint();
  const work=screen.getDisplayNearestPoint(cursor).workArea;
  const result=motion.step(drag,cursor,dragClock.now(),work,scale);
  if(result.expired)return release();
  if(result.rect){drag.lastCursor=cursor;win.setBounds(result.rect)}
}
ipcMain.on('vox-pet-ui',(e,k,v)=>{
  if(!valid(e)||shutting)return;
  if(k==='painted'){
    if(ready)return;
    layout();win.showInactive();
    if(!visible())return hidden();
    ready=true;lastPing=Date.now();write({t:'ready'});return;
  }
  if(!ready||!visible())return;
  if(k==='pulse'){if(Date.now()-lastPing<4500)write({t:'pulse'});return}
  if(k==='art-status'&&['ready','unavailable','decode-error'].includes(v)){write({t:'art-status',a:v});return}
  if(k==='fish-status'&&['ready','unavailable','invalid','decode-error'].includes(v)){write({t:'fish-status',a:v});return}
  if(k==='stop'){action('stop-voice');return}
  if(k==='settings'){action('open-settings');return}
  if(k==='menu'){if(!drag)menu();return}
  if(k==='hit'&&typeof v==='boolean'&&!drag){hit(v);return}
  if(k==='down'&&!drag&&motion.tokenOK(v)&&v>lastGesture){
    drag=motion.begin(v,screen.getCursorScreenPoint(),win.getBounds(),dragClock.now());
    if(!drag)return;
    lastGesture=v;hit(true);
    // Poll the absolute OS cursor while the verified renderer holds capture;
    // renderer-generated move events cannot drive any native repositioning.
    gestureTimer=setInterval(tickDrag,motion.TICK_MS);
    return;
  }
  if(k==='drag-alive'&&drag&&drag.token===v){const now=dragClock.now();if(now-drag.seen>motion.LEASE_MS)release();else drag.seen=now;return}
  if((k==='up'||k==='cancel')&&drag&&drag.token===v){release();return}
  if(k==='scale'&&!drag&&(v===-1||v===1)){scale=Math.round(Math.max(.7,Math.min(1.6,scale+.05*v))*100)/100;layout()}
});
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed',quit);
app.whenReady().then(async()=>{
  const input=await openChild(launchNonce,write);launchNonce=null;
  input.on('error',quit);input.on('end',quit);input.on('close',quit);
  const ses=session.fromPartition('vox-pet-ephemeral',{cache:false});
  ses.setPermissionCheckHandler(()=>false);ses.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  ses.setDisplayMediaRequestHandler((_r,cb)=>cb({}));
  ses.on('will-download',e=>e.preventDefault());
  const allowed=new Set(['index.html','style.css','renderer.js','fish-motion.js'].map(p=>pathToFileURL(path.join(__dirname,p)).href));
  ses.webRequest.onBeforeRequest((d,cb)=>cb({cancel:![...allowed].some(u=>samePage(d.url,u))&&!(d.resourceType==='image'&&d.url.length<=4*1024*1024+30&&/^data:image\/(?:webp|png);base64,/u.test(d.url))}));
  win=new BrowserWindow({show:false,width:238,height:192,transparent:true,frame:false,hasShadow:false,backgroundColor:'#00000000',
    resizable:false,fullscreenable:false,minimizable:false,maximizable:false,skipTaskbar:true,focusable:false,alwaysOnTop:true,
    webPreferences:{session:ses,preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
      webSecurity:true,webviewTag:false,devTools:false,backgroundThrottling:false}});
  win.setAlwaysOnTop(true,'floating');
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  win.webContents.on('render-process-gone',hidden);win.webContents.on('unresponsive',hidden);
  win.on('hide',hidden);win.on('minimize',hidden);win.on('closed',()=>{win=null;hidden()});
  screen.on('display-removed',()=>{if(drag){layoutPending=true;release()}else layout()});
  screen.on('display-metrics-changed',()=>{if(drag)layoutPending=true;else layout()});
  process.stdout.on('error',quit);
  readLines(input,80*1024,msg=>{
    if(!msg||typeof msg!=='object')return quit();
    if(msg.t==='ping'){lastPing=Date.now();if(ready&&visible())send('vox-pet-ping');return}
    if(msg.t==='fish-local'&&!fishLocal&&['ready','unavailable','invalid'].includes(msg.status)){
      fishLocal=true;
      const local=msg.status==='ready'?fishAssets.loadStaged(app.getPath('userData')):{status:msg.status};
      send('vox-pet-fish',local);return
    }
    if(msg.t==='art-none'&&!artwork){artwork='none';send('vox-pet-art',null);return}
    if(msg.t==='art'&&!artwork&&typeof msg.portrait==='string'&&msg.portrait.length<=64*1024&&
       /^data:image\/webp;base64,[a-z0-9+/]+=*$/iu.test(msg.portrait)){artwork=msg.portrait;send('vox-pet-art',artwork);return}
    if(msg.t==='view'){current=snapshot({...msg.v,petCaptionEnabled:typeof msg.v?.caption==='string'});send('vox-pet-view',current);return}
    quit();
  },quit);
  watchdog=setInterval(()=>{if(Date.now()-lastPing>6500)quit()},1000);
  await win.loadURL(page);
}).catch(err=>{try{process.stderr.write('pet-start '+String(err?.code??err?.name??'failed')+' '+String(err?.message??'').slice(0,180)+'\n')}catch{}app.exit(2)});
