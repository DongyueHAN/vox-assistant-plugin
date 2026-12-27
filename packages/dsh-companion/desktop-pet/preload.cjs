'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Expose fixed operations, no raw IPC channels, files, system services or network.
const send=(name,v)=>ipcRenderer.send('vox-pet-ui',name,v);
const on=(name,fn)=>{if(typeof fn!=='function')return;const f=(_e,v)=>fn(v);ipcRenderer.on(name,f);return ()=>ipcRenderer.removeListener(name,f)};
contextBridge.exposeInMainWorld('xiaozi',Object.freeze({
  view:fn=>on('vox-pet-view',fn),art:fn=>on('vox-pet-art',fn),
  artStatus:v=>{if(['ready','unavailable','decode-error'].includes(v))send('art-status',v)},
  fish:fn=>on('vox-pet-fish',fn),fishStatus:v=>{if(['ready','unavailable','invalid','decode-error'].includes(v))send('fish-status',v)},
  listenPulse:()=>on('vox-pet-ping',()=>send('pulse')),
  painted:()=>send('painted'),hit:b=>send('hit',b===true),
  down:n=>{if(Number.isSafeInteger(n)&&n>0)send('down',n)},
  dragAlive:n=>{if(Number.isSafeInteger(n)&&n>0)send('drag-alive',n)},
  up:n=>{if(Number.isSafeInteger(n)&&n>0)send('up',n)},
  scale:n=>send('scale',n===1?1:-1),menu:()=>send('menu'),settings:()=>send('settings'),stop:()=>send('stop')
}));
