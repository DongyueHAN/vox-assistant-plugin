import {createHash, randomUUID} from 'node:crypto';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {MemoryError} from '../core/model.js';

const NAMES = Object.freeze(['vox_memory_search', 'vox_history_search']);
const KEY = 'current';
const ROW = 'preset-chat';
const PRESET = '@deepseek-ai/dsh-agent-preset';
const REGISTRY = '@deepseek-ai/dsh-tool-registry-native';
const PATCH = 'cordis.patch.yml';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Full raw descriptor, not only the allowlist; never return or persist raw config.
function canonical(value) {
  if (value === undefined) return ['undefined'];
  if (value === null || ['string','number','boolean'].includes(typeof value)) return [typeof value,value];
  if (Array.isArray(value)) return ['array',value.map(canonical)];
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return ['object',Object.keys(value).sort().map(key=>[key,canonical(value[key])])];
  }
  throw err('CHAT_CONFIG_UNSAFE');
}
const fingerprint = value => digest(canonical(value));
const safeReasons = {
  CHAT_CONFIG_UNAVAILABLE:'宿主未提供受支持的配置编辑入口。',
  CHAT_CONFIG_UNSAFE:'当前配置结构或覆盖层无法安全确认，仅支持本 profile 的原生对话工具列表。',
  CHAT_CONFIG_STALE:'配置已变化，请刷新设置后重新确认。',
  CHAT_CONFIG_BROKEN:'对话模式的新配置未能通过宿主激活检查。',
  CHAT_CONFIG_RECOVERY:'上一次配置修改未能确认完成，请检查原生配置；不会自动改写。',
  CHAT_CONFIG_FAILED:'宿主未完成配置修改；未确认的记录将保留供检查。',
  CHAT_CONFIG_STORAGE:'无法确认工具配置修改记录已持久化。',
};
function err(code) { return new MemoryError(code,safeReasons[code]); }
function exactPath(a,b) { return process.platform==='win32' ? resolve(a).toLowerCase()===resolve(b).toLowerCase() : resolve(a)===resolve(b); }
function profileIdentity(profile) {
  if(typeof profile?.name!=='string'||!profile.name.trim()||
    ![profile.dir,profile.home,profile.patchPath].every(p=>typeof p==='string'&&isAbsolute(p)))throw err('CHAT_CONFIG_UNSAFE');
  const normalized=p=>process.platform==='win32'?resolve(p).toLowerCase():resolve(p);
  return digest([profile.name,...[profile.dir,profile.home,profile.patchPath].map(normalized)]);
}
function statOrMissing(path) { try{return lstatSync(path);}catch(e){if(e.code==='ENOENT')return null;throw e;} }
// ConfigEditor chooses HOME for a home-layer override, and can reconcile argv overlays.
// Without an authoritative public target API, deliberately refuse all nonempty shared
// patches and any argv overlay. No YAML guessing, no reads of unrelated profile data.
function defaultProfileCheck(profile, editor) {
  if (!profile || ![profile.dir,profile.home,profile.patchPath,editor?.documentPath].every(p=>typeof p==='string'&&isAbsolute(p)) ||
      !Array.isArray(profile.overlayPaths) || profile.overlayPaths.length ||
      !exactPath(profile.patchPath,join(profile.dir,PATCH)) || !exactPath(editor.documentPath,profile.patchPath) ||
      exactPath(profile.dir,profile.home)) throw err('CHAT_CONFIG_UNSAFE');
  try {
    const dir = realpathSync(profile.dir), home = realpathSync(profile.home);
    if (!exactPath(dir,profile.dir)||!exactPath(home,profile.home)||exactPath(dir,home)) throw err('CHAT_CONFIG_UNSAFE');
    const own = statOrMissing(profile.patchPath);
    if (own && (!own.isFile()||own.isSymbolicLink()||own.nlink!==1||!exactPath(realpathSync(profile.patchPath),profile.patchPath))) throw err('CHAT_CONFIG_UNSAFE');
    const sharedPath = join(profile.home,PATCH), shared = statOrMissing(sharedPath);
    if (shared) {
      if (!shared.isFile()||shared.isSymbolicLink()||shared.size>1_000_000) throw err('CHAT_CONFIG_UNSAFE');
      const source=readFileSync(sharedPath,'utf8').replace(/^\uFEFF/u,'');
      // Permit only empty file, whitespace/comment lines, or literal empty array.
      // Do not attempt to parse nonempty YAML, tags, aliases, directives.
      const meaningful=source.split(/\r?\n/u).map(line=>line.trim()).filter(line=>line&&!line.startsWith('#'));
      if (meaningful.length && !(meaningful.length===1&&/^\[\s*\](?:\s+#.*)?$/u.test(meaningful[0]))) throw err('CHAT_CONFIG_UNSAFE');
    }
  } catch (e) { if(e instanceof MemoryError)throw e;throw err('CHAT_CONFIG_UNSAFE'); }
}
function inspectConfig(config) {
  if (!config || config.id!=='chat' || !Array.isArray(config.plugins)) throw err('CHAT_CONFIG_UNSAFE');
  // Require exact one native registry anywhere, and direct unconditionally enabled row.
  const matches=[];
  function scan(rows,depth=0) {
    if(depth>16||!Array.isArray(rows)) throw err('CHAT_CONFIG_UNSAFE');
    for(const row of rows) {
      if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.name!=='string') throw err('CHAT_CONFIG_UNSAFE');
      if(row.name===REGISTRY)matches.push({row,depth});
      else if(/(?:^|\/)dsh-tool-registry-/u.test(row.name)||row.id==='tool-registry-native')throw err('CHAT_CONFIG_UNSAFE');
      if(row.group===true)scan(row.config,depth+1);
    }
  }
  scan(config.plugins);
  if(matches.length!==1||matches[0].depth!==0) throw err('CHAT_CONFIG_UNSAFE');
  const row=matches[0].row, allow=row.config?.allow;
  if(!row.config||typeof row.config!=='object'||Array.isArray(row.config)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(row.config)))throw err('CHAT_CONFIG_UNSAFE');
  if(row.id!=='tool-registry-native'||(row.disabled!==undefined&&row.disabled!==false)||row.group||
    !Array.isArray(allow)||allow.some(v=>typeof v!=='string'||!v.trim())||new Set(allow).size!==allow.length)
    throw err('CHAT_CONFIG_UNSAFE');
  return {allow,row,hash:fingerprint(config)};
}
const subset=allow=>NAMES.filter(name=>allow.includes(name));
const isHash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/u.test(s);
function validLedger(l) {
  const list=v=>Array.isArray(v)&&v.length<=NAMES.length&&v.every(x=>NAMES.includes(x))&&new Set(v).size===v.length;
  return l===undefined||l===null||(l.version===1&&['pending','complete','needs-recovery'].includes(l.stage)&&
    ['enable','disable'].includes(l.operation)&&isHash(l.profileIdentity)&&isHash(l.before)&&isHash(l.after)&&list(l.owned)&&list(l.beforeOwned)&&list(l.afterOwned)&&
    typeof l.nonce==='string'&&typeof l.updatedAt==='number');
}
function rewrite(raw,allow) {
  const copy=structuredClone(raw);
  inspectConfig(copy).row.config.allow=allow;
  return copy;
}

export function createChatToolsConfig({configEditor,profileContext,agentPresets,metadata,readProfileLayers=defaultProfileCheck}) {
  let tail=Promise.resolve(),closed=false;
  const serial=fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result;};
  const ledger=()=>{const l=metadata.get(KEY);if(!validLedger(l))throw err('CHAT_CONFIG_RECOVERY');return l??null;};
  async function save(value) {
    try { await metadata.put(KEY,value); } catch { throw err('CHAT_CONFIG_STORAGE'); }
  }
  function context() {
    const editor=configEditor?.(), profile=profileContext?.(), presets=agentPresets?.();
    if(!editor||!presets||typeof presets.resolve!=='function'||typeof editor.entries!=='function'||typeof editor.edit!=='function'||!profile)
      throw err('CHAT_CONFIG_UNAVAILABLE');
    readProfileLayers(profile,editor);
    const rows=editor.entries().filter(e=>e.options?.id===ROW);
    if(rows.length!==1||rows[0].options?.name!==PRESET||!rows[0].fiber)
      throw err('CHAT_CONFIG_UNSAFE');
    const entry=rows[0], raw=structuredClone(entry.options.config), inspected=inspectConfig(raw);
    return {editor,profile,identity:profileIdentity(profile),presets,entry,raw,...inspected};
  }
  async function healthy(ctx) {
    try {const v=await ctx.presets.resolve('chat');return v?.id==='chat'&&!v.broken;} catch{return false;}
  }
  function makeStatus(ctx,l,health,code) {
    const allowed=ctx?subset(ctx.allow):[];
    const owned=ctx&&l?l.owned.filter(name=>allowed.includes(name)):[];
    const phase=l?.stage==='needs-recovery'?'needs-recovery':l?.stage==='pending'?'pending':!ctx||!health?'unavailable':
      allowed.length===NAMES.length?'enabled':allowed.length?'partial':'disabled';
    const ready=health&&ctx&&phase!=='pending'&&phase!=='needs-recovery';
    const uncertain=l&&['pending','needs-recovery'].includes(l.stage)?NAMES.filter(name=>[...l.beforeOwned,...l.afterOwned].includes(name)):[];
    return {
      available:Boolean(ready),enabled:Boolean(health&&allowed.length===NAMES.length),
      allowed,owned,uncertain,revision:digest([ctx?.identity??null,ctx?.hash??null,l?.nonce??null,l?.stage??null,owned,phase]),
      state:phase,canEnable:Boolean(ready&&allowed.length<NAMES.length),canRestore:Boolean(ready&&owned.length),
      restartRequired:true,
      ...(ctx?.profile?.name?{profile:String(ctx.profile.name).slice(0,160)}:{}),
      ...(code?{reason:safeReasons[code]??safeReasons.CHAT_CONFIG_FAILED}:{}),
    };
  }
  // Recovery reads effective descriptor and health only; no profile writes.
  // If an in-flight write is exactly the expected before/after state, checkpoint
  // the corresponding ownership. Any other descriptor is ambiguous, fail closed.
  async function view(signal) {
    signal?.throwIfAborted();
    let ctx,l,health;
    try {
      l=ledger();ctx=context();
      if(l&&l.profileIdentity!==ctx.identity) {
        // The ownership ledger is profile-bound. Never reconcile a copied
        // ledger against an unrelated profile, even with the same descriptor.
        const foreign={...l,stage:'needs-recovery'};
        return {ctx:null,l:foreign,health:false,status:makeStatus(null,foreign,false,'CHAT_CONFIG_RECOVERY')};
      }
      health=await healthy(ctx);
      if(l&&(l.stage==='pending'||l.stage==='needs-recovery')) {
        if(health&&(ctx.hash===l.after||ctx.hash===l.before)) {
          const owned=ctx.hash===l.after?l.afterOwned:l.beforeOwned;
          const recovered={...l,owned,stage:'complete',updatedAt:Date.now(),nonce:randomUUID()};
          delete recovered.errorCode;await save(recovered);l=recovered;
        } else if(l.stage!=='needs-recovery') {
          const unresolved={...l,stage:'needs-recovery',errorCode:'CHAT_CONFIG_RECOVERY',updatedAt:Date.now(),nonce:randomUUID()};
          await save(unresolved);l=unresolved;
        }
      }
      // Observed user removal relinquishes ownership permanently. Re-added
      // names are thereafter treated as preexisting. Unobserved remove/readd
      // with identical effective descriptor cannot be distinguished by host.
      if(l?.stage==='complete') {
        const owned=l.owned.filter(name=>ctx.allow.includes(name));
        if(owned.length!==l.owned.length) {
          const relinquished={...l,owned,beforeOwned:owned,afterOwned:owned,before:ctx.hash,after:ctx.hash,updatedAt:Date.now(),nonce:randomUUID()};
          await save(relinquished);l=relinquished;
        }
      }
      signal?.throwIfAborted();
      return {ctx,l,health,status:makeStatus(ctx,l,health,l?.stage==='needs-recovery'?'CHAT_CONFIG_RECOVERY':!health?'CHAT_CONFIG_BROKEN':undefined)};
    } catch(e) {
      if(signal?.aborted)throw e;
      return {ctx:null,l:l??null,health:false,status:makeStatus(null,l??null,false,e instanceof MemoryError?e.code:'CHAT_CONFIG_UNSAFE')};
    }
  }
  async function lockedEdit(ctx,expected,next,onDerived=()=>{}) {
    await ctx.editor.edit(ctx.entry,current=>{
      // Same lock used by ConfigEditor. Re-check higher layers under lock.
      const liveProfile=profileContext?.();
      if(profileIdentity(liveProfile)!==ctx.identity)throw err('CHAT_CONFIG_STALE');
      readProfileLayers(liveProfile,ctx.editor);
      if(inspectConfig(current).hash!==expected)throw err('CHAT_CONFIG_STALE');
      const proposed=structuredClone(next);onDerived();return proposed;
    });
  }
  return {
    status(signal) {return serial(async()=>{if(closed)throw err('CHAT_CONFIG_UNAVAILABLE');return (await view(signal)).status;});},
    change({enabled,expectedRevision},signal) {
      return serial(async()=>{
        if(closed)throw err('CHAT_CONFIG_UNAVAILABLE');
        if(typeof enabled!=='boolean'||typeof expectedRevision!=='string')throw err('CHAT_CONFIG_UNSAFE');
        const current=await view(signal), {ctx,l,status}=current;
        if(!ctx||!status.available) throw err(['pending','needs-recovery'].includes(status.state)?'CHAT_CONFIG_RECOVERY':'CHAT_CONFIG_UNSAFE');
        if(status.revision!==expectedRevision)throw err('CHAT_CONFIG_STALE');
        const owned=l?.owned??[];
        const introduced=enabled?NAMES.filter(n=>!ctx.allow.includes(n)):[];
        const afterAllow=enabled?[...ctx.allow,...introduced]:ctx.allow.filter(n=>!owned.includes(n));
        const afterOwned=enabled?[...owned,...introduced]:[];
        const next=rewrite(ctx.raw,afterAllow), after=fingerprint(next);
        if(after===ctx.hash)return {...status,message:'配置已处于所请求的状态。'};
        const pending={version:1,profileIdentity:ctx.identity,stage:'pending',owned:[...owned],before:ctx.hash,after,
          beforeOwned:[...owned],afterOwned,operation:enabled?'enable':'disable',updatedAt:Date.now(),nonce:randomUUID()};
        signal?.throwIfAborted();
        await save(pending); // durable intent before host mutation
        // From this point complete or recover rather than abort midway.
        let derived=false;
        try {
          await lockedEdit(ctx,ctx.hash,next,()=>{derived=true;});
          let fresh=context();
          if(fresh.identity!==ctx.identity||fresh.hash!==after)throw err('CHAT_CONFIG_STALE');
          if(!await healthy(fresh)) {
            // A preset row may have activated while its child mount is broken.
            // Compensate only our exact just-added delta; never overwrite
            // intervening changes or auto-readd tools removed on restore.
            if(enabled&&introduced.length) {
              try {
                await lockedEdit(fresh,after,rewrite(fresh.raw,fresh.allow.filter(n=>!introduced.includes(n))));
                fresh=context();
                if(fresh.identity!==ctx.identity||fresh.hash!==ctx.hash||!await healthy(fresh))throw err('CHAT_CONFIG_RECOVERY');
                await save({...pending,stage:'complete',owned:[...owned],updatedAt:Date.now(),nonce:randomUUID(),errorCode:'CHAT_CONFIG_BROKEN'});
                throw err('CHAT_CONFIG_BROKEN');
              } catch(e) {if(e instanceof MemoryError&&e.code==='CHAT_CONFIG_BROKEN')throw e;}
            }
            throw err('CHAT_CONFIG_RECOVERY');
          }
          await save({...pending,stage:'complete',owned:afterOwned,updatedAt:Date.now(),nonce:randomUUID()});
          return {...(await view()).status,message:'已保存当前 profile 的对话工具配置。重启宿主或新建会话后使用新配置。'};
        } catch(e) {
          // Do not claim a failure rolled back unless the current descriptor
          // and healthy preset actually match the durable before state.
          if(e instanceof MemoryError&&e.code==='CHAT_CONFIG_BROKEN')throw e;
          let observed;
          try {observed=context();} catch {}
          const restored=Boolean(observed&&observed.identity===ctx.identity&&(!derived||observed.hash===ctx.hash)&&await healthy(observed));
          await save({...pending,stage:restored?'complete':'needs-recovery',owned:[...owned],updatedAt:Date.now(),nonce:randomUUID(),
            errorCode:restored?'CHAT_CONFIG_FAILED':'CHAT_CONFIG_RECOVERY'});
          if(!derived&&e instanceof MemoryError&&e.code==='CHAT_CONFIG_STALE')throw e;
          throw err(restored?'CHAT_CONFIG_FAILED':'CHAT_CONFIG_RECOVERY');
        }
      });
    },
    close() {closed=true;return tail;},
  };
}
