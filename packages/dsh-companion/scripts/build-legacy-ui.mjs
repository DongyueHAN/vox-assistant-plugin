/**
 * Build the companion's browser overlay by reusing the existing vox-assistant-plugin
 * renderer instead of redrawing the pet.
 *
 * The legacy fragments are a IIFE body that ends in the old shell adapter.
 * Generates the complete legacy renderer including workbench, journal,
 * model selection, local voice portal and Shell adapter.
 */
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {adaptCompletionInbox,adaptCompletionSummary} from './completion-renderer.mjs';
import {addLocalMediaAdapter} from './local-renderer.mjs';
import {upgradeVoiceConsent, upgradeTypedNotice} from './legacy-consent.mjs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '..');
const repoRoot = path.resolve(packageRoot, '..', '..');
const target=process.argv.find(arg=>arg.startsWith('--platform='))?.slice(11) ?? 'auto';
async function buildClient(platform) {
if (!['windows','macos'].includes(platform)) throw Error('invalid renderer platform');
const rendererRoot = 'platforms/'+platform+'/arch';
const source = (relative) => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const {wire} = await import(pathToFileURL(path.join(repoRoot, rendererRoot+'/plugin/voice/wire-contract.mjs')).href);

const placeholder = (shape) => 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">'
  + '<rect width="96" height="96" rx="22" fill="#e9e2f8"/>' + shape + '</svg>', 'utf8',
).toString('base64');

let bundle = '';
for (const name of [
  '00-desktop-view.jsfrag',
  '10-media-session.jsfrag',
  '20-widget-and-work-state.jsfrag',
]) {
  let fragment=source(rendererRoot+'/renderer-src/'+name).replaceAll('\r\n','\n');
  if(name==='00-desktop-view.jsfrag')fragment=adaptCompletionInbox(fragment);
  if(name==='20-widget-and-work-state.jsfrag'){
    fragment=upgradeVoiceConsent(fragment).replace('return {dispose,shell,connectReminders,','return {dispose,shell,refreshAvatar:()=>wear(skin),connectReminders,');
    if(platform==='windows'){
      fragment=fragment.replace('retention.checked=true;retention.setAttribute','retention.checked=!privateOnly;retainLabel.hidden=privateOnly;retention.setAttribute')
        .replace('retention.disabled=busy;recordRow','retention.disabled=busy||privateOnly;recordRow')
        .replace('resume,ticket,retention.checked);','resume,ticket,!privateOnly&&retention.checked);')
        .replace("return retention.checked?{mode:'model'","return !privateOnly&&retention.checked?{mode:'model'");
    }
  }
  bundle += fragment+'\n';
}
bundle += source(rendererRoot+'/plugin/voice/work-intent.mjs')
  .replace(/^export (?=function )/gmu, '').trimEnd() + '\n';
for (const name of ['40-workbench-and-chat-ui.jsfrag','50-dsh-request-transport.jsfrag','60-chat-delivery-and-view.jsfrag','70-dsh-shell-adapter.jsfrag']) {
  let fragment = source(rendererRoot+'/renderer-src/'+name);
  if(name==='60-chat-delivery-and-view.jsfrag'){
    fragment=upgradeTypedNotice(fragment);
    // RC.5 layout.selectPanel only recognizes sidebar.panellist entries.
    // Register the same journal panel as a navigable global page in both builds.
    const registration="  ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panelId},JournalPanel));";
    if(!fragment.includes(registration))throw Error('journal main registration not found');
    fragment=fragment.replace(registration,registration+"\n  ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:panelId,order:46,label:()=> '\u5c0f\u7d2b\u8bed\u97f3'},()=>h('svg',{width:20,height:20,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,'aria-hidden':true},h('path',{d:'M4 5h16v12H9l-5 3z'}))));");
  }
  if (name === '70-dsh-shell-adapter.jsfrag') {
    if(platform==='windows')bundle+=fs.readFileSync(path.join(here,'native-voice-client.jsfrag'),'utf8')+'\n';
    fragment = fragment.replace("function dailyVoiceSocket(win,location){", "function dailyVoiceSocket(win,location){\n"
      + "  if(win.top===win&&win.isSecureContext&&['http:','https:'].includes(location.protocol)&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)){\n"
      + "    return path=>{if("+(platform==='windows'?"!['/dsh-purple-live/v1/call','/dsh-purple-live/v1/pet-control'].includes(path)":"path!=='/dsh-purple-live/v1/call'")+")throw Error('Unexpected voice route');const url=new URL(path,location.origin);url.protocol=location.protocol==='https:'?'wss:':'ws:';return new win.WebSocket(url.href);};\n"
      + "  }");
    fragment=adaptCompletionSummary(addLocalMediaAdapter(fragment,platform==='windows'));
    fragment = fragment.replace("id: 'dsh-purple-companion-p1a'", "id: '@vox/dsh-companion'");
  }
  bundle += fragment + '\n';
}
// The optional authorized local assets are validated exactly as the legacy
// builder validates them. The default generated artifact remains neutral.
const assetDir = process.env.XIAOZI_ARCH_RENDER_ASSETS;
const manifest = assetDir ? JSON.parse(fs.readFileSync(path.join(assetDir,'manifest.json'),'utf8')) : null;
const readAsset = name => {
  const file=path.join(assetDir,name), st=fs.lstatSync(file);
  if (!st.isFile() || st.nlink!==1 || st.size>1024*1024) throw Error('unsafe renderer asset');
  const bytes=fs.readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex')!==manifest[name]) throw Error('renderer SHA-256 mismatch: '+name);
  return bytes;
};
const renderImage=(name,fallback)=>{
  if(!assetDir)return fallback;
  const bytes=readAsset(name);
  if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP')throw Error('invalid WebP asset');
  return 'data:image/webp;base64,'+bytes.toString('base64');
};
const cues=assetDir?['wake-1.pcm','wake-2.pcm','wake-3.pcm'].map(name=>{
  const bytes=readAsset(name);if(!bytes.length||bytes.length%2||bytes.length>144000)throw Error('invalid cue');
  return bytes.toString('base64');
}):[];
if(manifest&&Object.keys(manifest).sort().join()!==['mark.webp','portrait.webp','wake-1.pcm','wake-2.pcm','wake-3.pcm'].sort().join())throw Error('invalid asset manifest');
bundle = bundle.replace('/*PURPLE_WIRE_CONTRACT*/', 'const purpleWire=Object.freeze(' + JSON.stringify(wire) + ');');
bundle = bundle.replace('__XIAOZI_PORTRAIT__', JSON.stringify(renderImage('portrait.webp',placeholder('<circle cx="48" cy="48" r="21" fill="#745db2"/>'))));
bundle = bundle.replace('__XIAOZI_MARK__', JSON.stringify(renderImage('mark.webp',placeholder('<path d="M48 18 78 48 48 78 18 48Z" fill="#745db2"/>'))));
bundle = bundle.replace('__XIAOZI_CUES__', JSON.stringify(cues));
if (bundle.includes('__XIAOZI_')) throw new Error('unfilled legacy renderer token');

return '/* Generated by scripts/build-legacy-ui.mjs from legacy renderer fragments. */\n' + bundle.replace(/[ \t]+(?=\r?\n)/g,'').trimEnd() + '\n';
}
// A neutral source install works on either desktop. Only the active renderer registers.
// A separately prepared, platform-specific private preview is never a tracked output.
if(process.env.XIAOZI_ARCH_RENDER_ASSETS && (target==='auto'||!process.env.XIAOZI_ARCH_CLIENT_OUT||
  path.resolve(process.env.XIAOZI_ARCH_CLIENT_OUT)===path.join(packageRoot,'client.js')))throw Error('local media builds need --platform and a separate XIAOZI_ARCH_CLIENT_OUT');
const client=target==='auto'
  ? "/* Generated neutral Windows/macOS companion. */\nif (/^Mac/.test(globalThis.navigator?.platform||'')) {\n"+await buildClient('macos')+'} else {\n'+await buildClient('windows')+'}\n'
  : await buildClient(target);
const output = process.env.XIAOZI_ARCH_CLIENT_OUT || path.join(packageRoot, 'client.js');
fs.writeFileSync(output, client);
console.log(`built ${output} (${Buffer.byteLength(client)} bytes)`);
