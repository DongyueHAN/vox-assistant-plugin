// Run the *packaged* Electron main module against an isolated in-memory
// BrowserWindow, IPC sender, two monitors and writable parent stdio. This is
// an API-contract test, not a claim about real Windows composition or devices.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url),dir=fileURLToPath(new URL('../desktop-pet/',import.meta.url));
test('Electron main contract: paint then visibility, bounded verified IPC, display handoff, right-click controls, hiding/stop',async()=>{
  const out=[],menus=[],calls=[];let win,quits=0,displayPoint={x:100,y:100},opts;
  const app=Object.assign(new EventEmitter(),{commandLine:{appendSwitch(){}},disableHardwareAcceleration(){},
    whenReady:()=>Promise.resolve(),quit:()=>quits++,exit:()=>quits++});
  const ipcMain=new EventEmitter();
  const primary={x:0,y:0,width:1500,height:1000},left={x:-1280,y:-120,width:1280,height:960};
  const screen=Object.assign(new EventEmitter(),{getDisplayNearestPoint:p=>({workArea:p.x<0?left:primary}),
    getPrimaryDisplay:()=>({workArea:primary}),getCursorScreenPoint:()=>displayPoint});
  const ses=Object.assign(new EventEmitter(),{setPermissionCheckHandler(){},setPermissionRequestHandler(){},
    setDisplayMediaRequestHandler(){},webRequest:{onBeforeRequest(){}}});
  class Window extends EventEmitter{
    constructor(o){super();win=this;opts=o;this.visible=false;
      this.webContents=Object.assign(new EventEmitter(),{mainFrame:{url:pathToFileURL(join(dir,'index.html')).href},
        setZoomFactor:n=>{this.scale=n},isDestroyed:()=>false,setWindowOpenHandler(){},send:(...args)=>calls.push(args)});
    }
    isDestroyed(){return false}
    isVisible(){return this.visible}
    isMinimized(){return false}
    setAlwaysOnTop(){}
    setBounds(b){this.bounds={...b}}
    getBounds(){return {...this.bounds}}
    setPosition(x,y){this.bounds={...this.bounds,x,y}}
    showInactive(){this.visible=true}
    async loadURL(){}
    setIgnoreMouseEvents(n){this.ignored=n}
  }
  const electron={app,BrowserWindow:Window,screen,ipcMain,session:{fromPartition:()=>ses},
    Menu:{buildFromTemplate:model=>({popup:()=>menus.push(model)})}};
  const io={env:{},stdin:new PassThrough(),stdout:new PassThrough()};
  io.stdout.on('data',b=>out.push(JSON.parse(b.toString().trim())));
  const source=readFileSync(join(dir,'main.cjs'),'utf8');
  runInNewContext(source,{__dirname:dir,require:k=>k==='electron'?electron:k==='./private-link.cjs'?{openChild:async()=>io.stdin}:['./protocol.cjs','./drag.cjs','./fish-assets.cjs'].includes(k)?require(join(dir,k)):require(k),
    process:io,Date,JSON,URL,setTimeout,clearTimeout,setInterval,clearInterval,console});
  await new Promise(r=>setImmediate(r));
  const cmd=(k,v,frame=win.webContents.mainFrame)=>ipcMain.emit('vox-pet-ui',{sender:win.webContents,senderFrame:frame},k,v);
  assert.equal(opts.transparent,true);assert.equal(opts.alwaysOnTop,true);assert.equal(opts.focusable,false);
  assert.equal(opts.webPreferences.nodeIntegration,false);assert.equal(opts.webPreferences.sandbox,true);
  assert.deepEqual(out,[]);cmd('painted',null,{url:'https://wrong-host'});assert.deepEqual(out,[]);
  cmd('painted');assert.equal(win.isVisible(),true);assert.deepEqual(out,[{t:'ready'}]);
  const from={...win.bounds};displayPoint={x:from.x+60,y:from.y+60};cmd('down',1);
  await new Promise(r=>setTimeout(r,180));displayPoint={x:-600,y:100};cmd('drag-alive',1);await new Promise(r=>setTimeout(r,60));cmd('up',1);assert.ok(win.bounds.x<0&&win.bounds.x>=left.x);
  const before=win.scale;cmd('scale',1);assert.ok(win.scale>before);
  cmd('hit',false);assert.equal(win.ignored,true);cmd('hit',true);assert.equal(win.ignored,false);
  io.stdin.write(JSON.stringify({t:'view',v:{state:'speaking',active:true,outputLevel:.5,caption:'当前可见'}})+'\n');
  assert.equal(calls.at(-1)[1].caption,'当前可见');cmd('menu');const menu=menus.at(-1);
  menu.find(x=>x.label==='回到绑定会话').click();menu.find(x=>x.label==='打断当前语音回答').click();cmd('stop');
  assert.deepEqual(out.slice(-3).map(m=>m.a),['open-session','interrupt','stop-voice']);
  cmd('stop',null,{url:'file:///badfile'});assert.deepEqual(out.at(-1),{t:'action',a:'stop-voice'});
  io.stdin.write('{"t":"ping"}\n');assert.equal(calls.at(-1)[0],'vox-pet-ping');cmd('pulse');assert.equal(out.at(-1).t,'pulse');
  win.emit('hide');assert.equal(quits,1);assert.equal(out.at(-1).t,'hidden');cmd('stop');assert.equal(out.at(-1).t,'hidden');
});
