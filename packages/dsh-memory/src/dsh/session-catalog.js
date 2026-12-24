import {assertScope,fail,PERSONAL_SCOPE,workspaceScope} from '../core/model.js';
import {XIAOZI_PRESET} from './preset.js';

const LIMIT=60;
const clip=(value,max=180)=>typeof value==='string'?Array.from(value).slice(0,max).join(''):'';
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/u.test(id);

// The RC.5 native Session list uses live metadata projections or persisted
// summary caches, not readSurface/readSession/readTitle or content search.
// List rows are discovery hints, NEVER the authority for granting/reading.
export function createSessionCatalog({controller,workspace,agentFor,presetOf}){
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
     workspaceTitle:g.workspace===null?null:snap?.byId.get(g.workspace)?.title??null};
   }),
  };
 }
 async function list({scope,purpose,query='',bindings=[],grants=[]},signal){
  assertScope(scope);
  if(!['history','binding'].includes(purpose))fail('INVALID_INPUT','请选择会话用途。');
  if(typeof query!=='string'||query.length>160||query.includes('\0'))fail('INVALID_INPUT','会话筛选最多 160 个字符。');
  if(!controller()?.list)fail('UNAVAILABLE','宿主没有原生会话列表接口；可在下方手动填写完整会话 ID。');
  const snap=snapshot();
  if(!snap)fail('UNAVAILABLE','无法核实宿主工作区或归档状态；请刷新。');
  let result;
  try{result=await controller().list({},signal)}
  catch{signal?.throwIfAborted();fail('UNAVAILABLE','无法读取宿主会话列表；可手动填写 ID，授权时仍由宿主核查。')}
  signal?.throwIfAborted();
  if(!Array.isArray(result?.items))fail('UNAVAILABLE','原生会话列表格式不可用。');
  const byBinding=new Map(bindings.map(b=>[b.sessionId,b]));
  const currentGrants=new Set(grants.filter(g=>g.scope===scope).map(g=>g.sourceId));
  const currentBindings=new Set(bindings.filter(b=>b.scope===scope).map(b=>b.sessionId));
  const related=purpose==='history'?currentGrants:currentBindings;
  const rows=[];
  for(const r of result.items){
   const id=r?.sessionId;if(!validId(id))continue;
   const m=membership(snap,id),projection=r.projections?.values??{};
   const cachedPreset=typeof projection.agentPreset==='string'&&projection.agentPreset?projection.agentPreset:null;
   const live=liveRole(id);
   const preset=r.agentAvailable?(live??null):cachedPreset;
   const derived=!!r.parentSessionId||!!r.origin;
   const role=derived?'derived':preset===XIAOZI_PRESET?'xiaozi':preset?'ordinary':'unknown';
   const binding=byBinding.get(id);
   const matchesWorkspace=scope===PERSONAL_SCOPE||m.known&&m.workspaceId!==null&&scope===workspaceScope(m.workspaceId);
   let reason='',selectable=true;
   if(!m.known){selectable=false;reason='无法核实唯一工作区。'}
   else if(r.formatStatus==='migration-required'){selectable=false;reason='原生会话需要迁移，请先在 DSH 中打开核对。'}
   else if(purpose==='history'){
    if(derived){selectable=false;reason='子会话或派生会话不能作为普通历史来源。'}
    else if(role==='xiaozi'){selectable=false;reason='这是小紫会话；请使用下方的作用域绑定，不是普通历史授权。'}
    else if(!matchesWorkspace){selectable=false;reason='不属于当前工作区作用域。'}
    else reason=role==='unknown'?'模式元数据不全；授权时逐条核查原生记录。':'普通会话候选；授权时逐条核查原生记录。';
   }else{
    if(role!=='xiaozi'){selectable=false;reason='不是有效小紫会话。'}
    else if(m.archived){selectable=false;reason='会话已归档；先取消归档并打开，原绑定会保留。'}
    else if(!r.agentAvailable||live!==XIAOZI_PRESET){selectable=false;reason='请先打开此小紫会话。'}
    else if(r.running||!r.blank){selectable=false;reason='已有对话或正在运行；如需切换作用域，请新建空白小紫会话。'}
    else reason='空白且已打开的小紫会话，可选择个人或所属工作区。';
   }
   rows.push({id,title:clip(projection.title)||null,workspaceId:m.workspaceId,workspaceTitle:m.workspaceTitle,archived:m.archived,
    role,preset,agentAvailable:r.agentAvailable===true,running:r.running===true,blank:r.blank===true,updatedAt:Number.isFinite(r.updatedAt)?r.updatedAt:null,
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
 return{list,describe};
}