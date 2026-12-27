// Explicit opt-in isolated Edge/Chrome renderer exercise; no Electron, user
// profile, microphone, network service, native DSH process or interactive window.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,copyFile,realpath,rm,mkdir,stat} from 'node:fs/promises';
import {resolve,join,dirname,basename} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile),exe=process.argv[2];
if(process.platform!=='win32'||!exe||!['msedge.exe','chrome.exe'].includes(basename(exe).toLowerCase())||!(await stat(exe)).isFile())
  throw Error('Provide an installed Edge or Chrome executable to this Windows-only optional test.');
const dist=fileURLToPath(new URL('../desktop-pet/',import.meta.url));
const base=await realpath(tmpdir()),work=await mkdtemp(join(base,'vox-pet-browser-')),profile=join(work,'profile');
try{
  await mkdir(profile);
  const html=await readFile(join(dist,'index.html'),'utf8');
  await Promise.all(['style.css','renderer.js','fish-motion.js'].map(f=>copyFile(join(dist,f),join(work,f))));
  await writeFile(join(work,'harness.js'),"window.test={calls:[]};window.xiaozi=Object.fromEntries(['view','art','fish','fishStatus','listenPulse','painted','hit','down','move','up','scale','menu','settings','stop'].map(k=>[k,(a)=>{if(k==='view')test.draw=a;else test.calls.push(k)}]));");
  await writeFile(join(work,'assert.js'),[
    "const s=document.querySelector('#state'),b=document.querySelector('#stop'),p=document.querySelector('#pet'),o=document.createElement('output'),tests=[];",
    "test.draw({state:'idle'});tests.push(s.textContent==='待命'&&b.hidden);",
    "test.draw({state:'standby',micActive:true,wakeEnabled:true});tests.push(s.textContent==='等待唤醒'&&!b.hidden);",
    "test.draw({state:'speaking',micActive:true,assistantSpeaking:true,userSpeaking:true,outputLevel:1});document.querySelector('#mouth').getBoundingClientRect();document.querySelector('#mouth').getAnimations().forEach(a=>a.finish());tests.push(s.textContent==='双方在说'&&getComputedStyle(document.querySelector('#mouth')).height==='13px');",
    "b.click();document.querySelector('#menu').click();p.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true}));p.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));tests.push(test.calls.includes('stop')&&test.calls.includes('menu')&&test.calls.includes('scale'));",
    "test.draw({state:'speaking',active:true,caption:'<b>当前可见字幕</b>'});const c=document.querySelector('#caption');tests.push(!c.hidden&&c.textContent==='<b>当前可见字幕</b>'&&!c.querySelector('b'));test.draw({state:'speaking',active:true});tests.push(c.hidden&&!c.textContent);test.draw({state:'offline',active:false,micActive:false});tests.push(s.textContent==='未连接'&&b.hidden);const r=p.getBoundingClientRect();tests.push(r.width>30&&r.height>30);",
    "o.textContent=tests.every(Boolean)?'PET-GUI-8-OK':'PET-GUI-FAILED:'+tests;document.body.append(o);",
  ].join('\n'));
  await writeFile(join(work,'index.html'),html.replace('<script src="./renderer.js"></script>','<script src="./harness.js"></script><script src="./renderer.js"></script><script src="./assert.js"></script>'));
  const {stdout}=await run(resolve(exe),['--headless=new','--disable-gpu','--disable-extensions','--disable-sync','--disable-background-networking','--disable-component-update','--disable-breakpad','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'--dump-dom',pathToFileURL(join(work,'index.html')).href],
    {cwd:work,windowsHide:true,timeout:25000,maxBuffer:512*1024});
  assert.match(stdout,/<output>PET-GUI-8-OK<\/output>/u);
  console.log('PET-GUI-8-OK: actual packaged renderer + CSS and Chromium DOM; synthetic state/control boundary; no human desktop, devices, Electron window or LLM.');
}finally{
  if(dirname(work)===base&&/^vox-pet-browser-[a-z0-9]{6}$/iu.test(basename(work))&&await realpath(work)===work)
    await rm(work,{recursive:true,force:false,maxRetries:5,retryDelay:120});
}
