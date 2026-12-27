import {assertScope,fail,PERSONAL_SCOPE,workspaceScope} from '../core/model.js';
import {XIAOZI_PRESET} from './preset.js';

const LIMIT=60;
const clip=(value,max=180)=>typeof value==='string'?Array.from(value).slice(0,max).join(''):'';
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/u.test(id);

// The RC.5 native Session list uses live metadata projections or persisted
// summary caches, not readSurface/readSession/readTitle or content search.
// List rows are discovery hints, NEVER the authority for granting/reading.
export function createSessionCatalog({controller,workspace,agentFor,presetOf,liveMetadata,titleOf,privateScopeOf}){
 function snapshot(){
  try{
   const ws=workspace();
   if(!ws?.list||!Array.isArray(ws.archivedSessionIds))return null;
   const workspaces=[],byId=new Map(),members=new Map();
   for(const w of ws.list()){
    const row={id:w.id,scope:workspaceScope(w.id),title:clip(w.title)||w.id};
    workspaces.push(row);byId.set(w.id,row);
    for(const id of w.sessionIds){
     const previous=members.get(id)??[];previous.push(row);members.set(id,previous);
    }
   }
   return {workspaces,byId,members,archived:new Set(ws.archivedSessionIds)};
  }catch{return null}
 }
 function membership(snap,id){
  if(!snap)return{known:false,ambiguous:false,workspaceId:null,workspaceTitle:null,archived:null};
  const groups=snap.members.get(id)??[];
  return {known:groups.length<=1,ambiguous:groups.length>1,workspaceId:groups[0]?.id??null,
   workspaceTitle:groups[0]?.title??null,archived:snap.archived.has(id)};
 }
 function liveRole(id){
  const agent=agentFor?.(id);
  if(!agent)return null;
  try{return presetOf?.(agent)??null}catch{return null}
 }
 function metadataRow(r,snap){
  const id=r?.sessionId;
  if(!validId(id))return null;
  const m=membership(snap,id),p=r.projections?.values??{};
  const cachedPreset=typeof p.agentPreset==='string'&&p.agentPreset?p.agentPreset:null;
  const live=liveRole(id);
  // When a live composition exists, the recorded header/cached projection
  // must not substitute for its effective preset.
  const preset=r.agentAvailable?live:cachedPreset;
  const derived=!!r.parentSessionId||!!r.parentSession||!!r.origin||r.isSeeded===true||!!r.delegationDepth;
  const role=derived?'derived':preset===XIAOZI_PRESET?'xiaozi':preset?'ordinary':'unknown';
  let privateScope=null,privateUnknown=false;
  if(privateScopeOf){
   try{
    const hint=privateScopeOf(id);
    if(typeof hint==='string')privateScope=hint;
    else if(hint!==null)privateUnknown=true;
   }catch{privateUnknown=true}
  }
  return {id,title:clip(p.title)||null,preset,role,derived,hidden:r.hidden===true,private:r.private===true,visibility:r.visibility,workspaceId:m.workspaceId,workspaceTitle:m.workspaceTitle,
   membershipKnown:m.known,workspaceAmbiguous:m.ambiguous,archived:m.archived,
   cwd:typeof r.cwd==='string'?r.cwd:null,updatedAt:Number.isFinite(r.updatedAt)?r.updatedAt:null,
   agentAvailable:r.agentAvailable===true,running:r.running===true,blank:r.blank===true,
   exists:true,formatStatus:r.formatStatus??null,privateScope,privateUnknown};
 }
 async function metadata(signal){
  const native=controller();
  if(!native?.list)fail('UNAVAILABLE','宿主没有原生会话列表接口；可在下方手动填写完整会话 ID。');
  signal?.throwIfAborted();
  let result;
  try{result=await native.list({},signal??new AbortController().signal)}
  catch{signal?.throwIfAborted();fail('UNAVAILABLE','无法读取宿主会话列表；可手动填写 ID，授权时仍由宿主核查。')}
  signal?.throwIfAborted();
  if(!Array.isArray(result?.items))fail('UNAVAILABLE','原生会话列表格式不可用。');
  // Take the membership snapshot after native listing improves freshness when
  // workspace or archive state changes while the metadata call is in flight.
  const snap=snapshot();
  if(!snap)fail('UNAVAILABLE','无法核实宿主工作区或归档状态；请刷新。');
  const rows=[],seen=new Set();
  for(const item of result.items){
   const row=metadataRow(item,snap);
   if(!row||seen.has(row.id))continue;
   seen.add(row.id);rows.push(row);
  }
  return rows;
 }
 async function metadataOne(id,signal){
  if(!validId(id))fail('INVALID_INPUT','请输入有效的会话 ID。');
  signal?.throwIfAborted();
  // Public native metadata projection for a known live Session; no log read
  // or agent activation. Without this optional seam use the visible list.
  const agent=agentFor?.(id);
  if(agent?.session?.header?.id===id&&typeof liveMetadata==='function'){
   try{
    const header=agent.session.header,m=liveMetadata(agent.session);
    if(m&&typeof m.blank==='boolean'){
     const title=titleOf?.(agent.session),snap=snapshot();
     if(snap&&agentFor?.(id)===agent){
      const row=metadataRow({
       sessionId:id,cwd:header.cwd,parentSessionId:header.parentSessionId??header.parentSession,origin:header.origin,hidden:header.hidden,private:header.private,visibility:header.visibility,
       isSeeded:header.isSeeded,delegationDepth:header.delegationDepth,
       agentAvailable:true,running:agent.status==='running',blank:m.blank,formatStatus:'current',
       updatedAt:Math.max(header.createdAt??0,m.lastPromptAt??0),
       projections:{values:{title}},
      },snap);
      signal?.throwIfAborted();return row;
     }
    }
   }catch{signal?.throwIfAborted()}
  }
  return (await metadata(signal)).find(r=>r.id===id)??null;
 }
 function describe(bindings,grants){
  const snap=snapshot();
  return{
   workspaces:snap?.workspaces??[],
   bindingAvailability:bindings.map(b=>{
    const m=membership(snap,b.sessionId),live=liveRole(b.sessionId);
    return{sessionId:b.sessionId,archived:m.archived,workspaceId:m.workspaceId,
     mode:live===XIAOZI_PRESET?'live-xiaozi':live?'live-other':'not-open',
     scopeMatches:b.scope===PERSONAL_SCOPE?true:m.known&&m.workspaceId!==null&&b.scope===workspaceScope(m.workspaceId)};
   }),
   grantAvailability:grants.map(g=>{
    const m=membership(snap,g.sourceId);
    return{sourceId:g.sourceId,scope:g.scope,archived:m.archived,workspaceMatches:m.known?m.workspaceId===g.workspace:null,
     workspaceTitle:g.workspace===null?null:snap?.byId.get(g.workspace)?.title??null,
     enabled:g.enabled!==false,defaulted:g.mode==='default',mode:g.mode??'manual',
     ...(g.effective===undefined?{}:{effective:g.effective}),
     ...(g.reason===undefined?{}:{reason:g.reason})};
   }),
  };
 }
 async function list({scope,purpose,query='',bindings=[],grants=[]},signal){
  assertScope(scope);
  if(!['history','binding'].includes(purpose))fail('INVALID_INPUT','请选择会话用途。');
  if(typeof query!=='string'||query.length>160||query.includes('\0'))fail('INVALID_INPUT','会话筛选最多 160 个字符。');
  const nativeRows=await metadata(signal);
  const byBinding=new Map(bindings.map(b=>[b.sessionId,b]));
  const currentGrants=new Set(grants.filter(g=>g.scope===scope).map(g=>g.sourceId));
  const currentBindings=new Set(bindings.filter(b=>b.scope===scope).map(b=>b.sessionId));
  const related=purpose==='history'?currentGrants:currentBindings;
  const rows=[];
  for(const r of nativeRows){
   const {id,role,preset}=r,derived=role==='derived';
   const binding=byBinding.get(id);
   const matchesWorkspace=scope===PERSONAL_SCOPE||r.membershipKnown&&r.workspaceId!==null&&scope===workspaceScope(r.workspaceId);
   let reason='',selectable=true;
   if(!r.membershipKnown){selectable=false;reason='无法核实唯一工作区。'}
   else if(r.formatStatus==='migration-required'){selectable=false;reason='原生会话需要迁移，请先在 DSH 中打开核对。'}
   else if(purpose==='history'){
    if(derived){selectable=false;reason='子会话或派生会话不能作为普通历史来源。'}
    else if(role==='xiaozi'){selectable=false;reason='这是小紫会话；请在会话控制中按同一作用域管理历史检索权限，不是普通历史授权。'}
    else if(r.privateUnknown||typeof r.privateScope==='string'&&r.privateScope!==scope){selectable=false;reason='此会话曾使用私有记忆；仅允许同一已核实记忆作用域检索。'}
    else if(!matchesWorkspace){selectable=false;reason='不属于当前工作区作用域。'}
    else if(typeof r.privateScope==='string')reason='此会话曾使用私有记忆；仅在同一记忆作用域内授权，宿主将逐条核查。';
    else reason=role==='unknown'?'模式元数据不全；授权时逐条核查原生记录。':'普通会话候选；授权时逐条核查原生记录。';
   }else{
    if(role!=='xiaozi'){selectable=false;reason='不是有效小紫会话。'}
    else if(r.archived){selectable=false;reason='会话已归档；先取消归档并打开，原绑定会保留。'}
    else if(!r.agentAvailable||preset!==XIAOZI_PRESET){selectable=false;reason='请先打开此小紫会话。'}
    else if(r.running||!r.blank){selectable=false;reason='已有对话或正在运行；如需切换作用域，请新建空白小紫会话。'}
    else reason='空白且已打开的小紫会话，可选择个人或所属工作区。';
   }
   rows.push({id,title:r.title,workspaceId:r.workspaceId,workspaceTitle:r.workspaceTitle,archived:r.archived,
    role,preset,agentAvailable:r.agentAvailable,running:r.running,blank:r.blank,updatedAt:r.updatedAt,
    selectable,reason,granted:currentGrants.has(id),boundScope:binding?.scope??null,bindingSource:binding?.source??null});
  }
  const needle=query.trim().toLowerCase();
  const filtered=rows.filter(r=>{
   if(needle)return [r.title,r.id,r.workspaceTitle,r.workspaceId].some(v=>typeof v==='string'&&v.toLowerCase().includes(needle));
   if(purpose==='history')return ['ordinary','unknown'].includes(r.role)&&
    (scope===PERSONAL_SCOPE||r.workspaceId!==null&&scope===workspaceScope(r.workspaceId));
   return r.role==='xiaozi';
  });
  return{scope,purpose,items:filtered.slice(0,LIMIT),total:filtered.length,related:rows.filter(r=>related.has(r.id))};
 }
 return{list,describe,metadata,metadataOne};
}
