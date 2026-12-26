// Prepare a fresh official DSH web login landing page, NOT an OAuth action.
// Usage (Windows): node launch-isolated-login.mjs "D:\DeepSeek Harness"
// Never accepts an existing HOME, reads credentials or emits a bootstrap URL.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,realpathSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,basename} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

assert.equal(process.platform,'win32','Windows RC.5 installation required');
assert.equal(process.argv.length,3,'Usage: node launch-isolated-login.mjs <DSH install directory>');
const install=realpathSync(resolve(process.argv[2]));
const exe=join(install,'DeepSeek Harness.exe');
const cli=join(install,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
assert.ok(existsSync(exe),'DSH executable missing');
const home=mkdtempSync(join(realpathSync(tmpdir()),'vox-dsh-level3-auth-'));
assert.ok(basename(home).startsWith('vox-dsh-level3-auth-'));
const agentsHome=join(home,'agents-home');mkdirSync(agentsHome);
// Empty official patch is an ownership tag in the child command line, for safe
// later process identity verification. It changes no shipped configuration.
const ownerPatch=join(home,'login-owner.patch.yml');writeFileSync(ownerPatch,'[]\n',{flag:'wx'});
const env={};for(const [key,value] of Object.entries(process.env)){
 if(/^(?:DSH_|DEEPSEEK_|AGENTS_HOME$|ELECTRON_RUN_AS_NODE$)/i.test(key)||/TOKEN|API_KEY|AUTHORIZATION|SECRET|PASSWORD|PROXY/i.test(key))continue;
 env[key]=value;
}
Object.assign(env,{DSH_HOME:home,AGENTS_HOME:agentsHome,ELECTRON_RUN_AS_NODE:'1'});
const args=['--expose-internals',cli];
const version=spawnSync(exe,[...args,'--version'],{cwd:home,env,windowsHide:true,encoding:'utf8',timeout:20000});
assert.equal(version.status,0,'DSH version check failed');assert.equal(version.stdout?.trim(),'0.3.0-rc.5','unexpected DSH version');
// Fresh shipped profile only. Suppress config stdout/stderr, even though empty.
const init=spawnSync(exe,[...args,'--profile','web','--dump-config'],{cwd:home,env,windowsHide:true,stdio:'ignore',timeout:60000});
assert.equal(init.status,0,'fresh shipped web profile initialization failed');
const child=spawn(exe,[...args,'--profile','web','--patch',ownerPatch,'--host','127.0.0.1','--port','0'],{cwd:home,env,windowsHide:true,detached:true,stdio:'ignore'});
await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',()=>fail(Error('isolated official web launch failed')))});
// No --no-open flag: official DSH opens the UI in user's default browser.
// No calls to startSignIn, account RPC, model APIs, or credential stores.
await sleep(1500);assert.equal(child.exitCode,null,'official landing server exited early');
const marker={schema:1,purpose:'vox-memory-level3-auth',profile:'web',host:'127.0.0.1',createdAt:new Date().toISOString(),pid:child.pid};
const markerPath=join(home,'vox-level3-auth.json');writeFileSync(markerPath+'.tmp',JSON.stringify(marker,null,2)+'\n',{flag:'wx'});renameSync(markerPath+'.tmp',markerPath);
child.unref();
console.log(JSON.stringify({home,pid:child.pid}));