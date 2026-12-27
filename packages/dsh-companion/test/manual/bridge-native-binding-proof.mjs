// Windows native host proof: local fixture only, explicit isolated home, no credentials.
import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import net from 'node:net';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const [install,target]=process.argv.slice(2);assert.ok(install&&target&&path.basename(target).startsWith('vox-native-binding-'));
assert.equal(process.platform,'win32');
const base=path.resolve(target);fs.mkdirSync(base);const e=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY|^DSH_|^DEEPSEEK_|^VOX_|^AGENTS_HOME$)/i.test(k)));
const dirs={DSH_HOME:path.join(base,'dsh'),HOME:path.join(base,'profile'),USERPROFILE:path.join(base,'profile'),LOCALAPPDATA:path.join(base,'local'),APPDATA:path.join(base,'roaming'),AGENTS_HOME:path.join(base,'agents'),TMP:path.join(base,'tmp'),TEMP:path.join(base,'tmp')};for(const v of Object.values(dirs))fs.mkdirSync(v,{recursive:true});
Object.assign(e,dirs,{ELECTRON_RUN_AS_NODE:'1',VOX_BIND_PROOF:base});
const exe=path.join(install,'DeepSeek Harness.exe'),cli=path.join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
const version=spawnSync(exe,['--expose-internals',cli,'--version'],{cwd:base,env:e,windowsHide:true,encoding:'utf8',timeout:20000});assert.equal(version.status,0);assert.ok(['0.3.0-rc.5','0.4.0-rc.1'].includes(version.stdout.trim()));
const args=['--expose-internals',cli,'--profile','bindingproof'];const init=spawnSync(exe,[...args,'--from-default-profile','web','--dump-config'],{cwd:base,env:e,windowsHide:true,stdio:'ignore',timeout:60000});assert.equal(init.status,0);
fs.writeFileSync(path.join(e.DSH_HOME,'profiles','bindingproof','cordis.patch.yml'),[
'- insert:', '    - id: vox-binding-probe','      name: '+JSON.stringify(new URL('./bridge-native-binding-probe.mjs',import.meta.url).href),
'    - id: preset-vox-companion','      name: "@deepseek-ai/dsh-agent-preset"','      config:','        id: vox-companion','        name: Local Vox proof','        plugins: []',
'- id: session-title-llm','  disabled: true','- id: working-directory','  config:','    defaultDirectory: '+JSON.stringify(base),'- id: session-persistence-jsonl','  config:','    root: '+JSON.stringify(path.join(base,'sessions')),'- id: storage-json','  config:','    root: '+JSON.stringify(path.join(base,'storage')),'- id: agent-default-model','  config:','    provider: bind-fixture','    model: mock',''
].join('\n'));
const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
const child=spawn(exe,[...args,'--host','127.0.0.1','--port',String(port),'--no-open'],{cwd:base,env:e,windowsHide:true,stdio:['ignore','pipe','pipe']});let logs='';for(const io of [child.stdout,child.stderr])io.on('data',b=>logs=(logs+b.toString().replace(/https?:\/\/\S+/g,'[url]').replace(/(?:token|authorization|secret|credentials)[^\r\n]*/gi,'[redacted]')).slice(-8000));
try{const proof=path.join(base,'result.json'),end=Date.now()+90000;while(!fs.existsSync(proof)&&child.exitCode===null&&Date.now()<end)await sleep(200);if(!fs.existsSync(proof)){console.log(logs);throw Error('fixture did not complete')}const r=JSON.parse(fs.readFileSync(proof));console.log(JSON.stringify({host:version.stdout.trim(),...r}));assert.ok(r.passed,r.error??'native fixture failed')}finally{if(child.exitCode===null){const closed=new Promise(ok=>child.once('close',ok));child.kill();await closed}}
