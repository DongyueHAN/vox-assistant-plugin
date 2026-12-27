import {fail, assertText, revisionKey} from './model.js';
import {SAFE_CONFLICT} from './organization-run.js';

// Plan grammar intentionally cannot express file paths, tool calls, creation,
// instructions or hard deletion. Every reference must name the exact snapshot version.
function check(v,code,msg){if(!v)fail(code,msg)}
function shape(v,msg){check(v,'PLAN_SHAPE',msg)}
function keys(o,fields){shape(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields.slice().sort().join(','),'Unknown or missing plan fields.')}
export const snapshotAlias=index=>'r'+(index+1);
const ref=r=>({id:r.id,revision:r.revision});
const relativeTime=/(?:本次|此次|这次|这回|上次|下次|当前|现在|今天|昨天|明天|近期|最近|暂时)/u;
const same=(a,b)=>a.kind===b.kind&&a.text===b.text&&(!relativeTime.test(a.text)||a.validFrom===b.validFrom);
const flatten=s=>s.normalize('NFKC').replace(/[\s。！？；，,.;!?]+/gu,'');
function signature(text,pattern){return [...new Set(text.normalize('NFKC').match(pattern)??[])].sort().join('|')}
// The model still decides semantic duplication. These high-precision guards
// reject obvious mismatches, not pretend to be general language understanding.
function compatible(a,b){
 if(same(a,b))return true;
 if((relativeTime.test(a.text)||relativeTime.test(b.text))&&a.validFrom!==b.validFrom)return false;
 const literal=/[\p{Script=Latin}\p{N}]+(?:[._:/-][\p{Script=Latin}\p{N}]+)*/gu;
 const qualifier=/(?:本次|此次|这次|这回|上次|下次|当前|现在|以前|过去|曾经|今天|昨天|明天|近期|最近|以后|将来|暂时|永久|每次|一直|总是|偶尔|有时|通常|一般|如果|假如|除非|仅限|只在|只有|时候|期间|情况下|不吃|不喝|不喜欢|不愿|不会|不是|禁止|不得|不要|必须|授权|权限)/gu;
 if(signature(a.text,literal)!==signature(b.text,literal))return false;
 if(signature(a.text,qualifier)!==signature(b.text,qualifier))return false;
 const explicit=text=>/^(.{1,80}?)(?:是|为|叫作|叫做|等于|=)([^。！？；;\n]{1,100})[。！？]?$/u.exec(text.trim());
 const x=explicit(a.text),y=explicit(b.text);
 // Explicit "entity/property = value" statements preserve both sides.
 if(x&&y&&(flatten(x[1])!==flatten(y[1])||flatten(x[2])!==flatten(y[2])))return false;
 const directPreference=text=>/^(我|我的(?:朋友|家人|同学|同事))(?:更|比较|最)?(喜欢|偏好|爱吃|习惯用|不喜欢|不吃|不喝)([^。！？；，,;\n]{1,100})[。！？]?$/u.exec(text.trim());
 const pa=directPreference(a.text),pb=directPreference(b.text);
 if(pa&&pb){
   const relation=p=>['喜欢','偏好'].includes(p[2])?'喜欢':p[2];
   if(pa[1]!==pb[1]||relation(pa)!==relation(pb)||flatten(pa[3])!==flatten(pb[3]))return false;
 }
 return true;
}
function explicitSupersession(target,evidence){
 if(target.id===evidence.id||evidence.source?.kind!=='user')return null;
 // Require the owner explicitly names the old statement, followed by a
 // clear replacement/retraction marker. Merely mentioning a different
 // value, or an inference about what "now" means, is not permission.
 const old=target.text.trim().replace(/[。！？.!?]+$/u,'');
 for(const candidate of [evidence.source?.quote,evidence.text]){
   if(typeof candidate!=='string'||/假设|假如|如果|例如|比如|不用更正|不要更正|不必更正|未更正/u.test(candidate))continue;
   const words=candidate.trim().replace(/^(?:请)?记住[：:，,\s]+/u,'');
   const prefix=/^(?:更正|纠正|修正)[：:][\s]*/u.exec(words);
   if(!prefix)continue;
   const rest=words.slice(prefix[0].length);if(!rest.startsWith(old))continue;
   const tail=rest.slice(old.length).replace(/^[。；;，,\s]+/u,'');
   if(/^(?:改为|改成|应为|替换为|→|->)\s*\S/u.test(tail))return 'replace';
   if(/^(?:不再成立|已作废|作废|撤回)[。！？.!?]?$/u.test(tail))return 'retract';
 }
 return null;
}

/**
 * Validate the whole provider proposal first. Mutation claims and read-only
 * conflict references are separate: a merge can retain A while a conflict
 * references A (or its removed duplicate). All references are resolved from
 * the immutable authorized snapshot, never from provider-created objects.
 */
export function planBatch(snapshot,raw,at,{referenceSnapshot=snapshot}={}){
 keys(raw,['operations','unresolved']);
 shape(Array.isArray(raw.operations)&&Array.isArray(raw.unresolved)&&raw.operations.length+raw.unresolved.length<=64,'Invalid operation count.');
 const all=new Map(snapshot.map(r=>[r.id,r]));
 const aliases=new Map(referenceSnapshot.map((r,i)=>[snapshotAlias(i),r.id]));
 const claims=new Set(),evidenceClaims=new Set(),merges=[],updates=[],conflicts=[],rows=[];
 function lookup(reference){
   keys(reference,['id','revision']);
   check(typeof reference.id==='string'&&reference.id.length>0&&Number.isSafeInteger(reference.revision)&&reference.revision>0,'PLAN_REFERENCE','Invalid record reference.');
   const alias=aliases.get(reference.id), direct=all.get(reference.id);
   check(!alias||!direct||direct.id===alias,'PLAN_REFERENCE','Ambiguous record reference.');
   const r=all.get(alias??reference.id);
   check(r&&r.revision===reference.revision&&r.state==='active'&&r.kind!=='instruction','PLAN_REFERENCE','Unknown, inaccessible or stale record reference.');
   return r;
 }
 function claim(r){
   check(!claims.has(r.id),'PLAN_OVERLAP','A record is modified more than once.');
   claims.add(r.id);
   return r;
 }
 const unique=rs=>[...new Map(rs.map(r=>[r.id,r])).values()];
 const conflict=rs=>conflicts.push(unique(rs));
 function extractiveText(op,r,ev){
   let text;
   try{text=assertText(op.text)}catch{fail('PLAN_EVIDENCE','Invalid correction text.')}
   check(text!==r.text&&(text===ev.text||text===ev.source?.quote),'PLAN_EVIDENCE','Correction must quote a different stored statement exactly.');
   return text;
 }
 // Phase 1: structural and referential validation. Never reserve "used" IDs
 // merely because they appear in an unresolved group.
 for(const op of raw.operations){
   shape(op&&typeof op==='object'&&!Array.isArray(op)&&typeof op.op==='string','Each operation must be an object with an op string.');
   if(op.op==='merge'){
     keys(op,['op','keep','remove']);const keep=claim(lookup(op.keep));
     shape(Array.isArray(op.remove)&&op.remove.length>0&&op.remove.length<=32,'Merge needs 1–32 other records.');
     const others=op.remove.map(reference=>claim(lookup(reference)));
     check(others.every(r=>r.kind===keep.kind),'PLAN_OPERATION','Cannot merge different kinds.');
     merges.push({keep,members:[keep,...others]});
   }else if(op?.op==='correct'||op?.op==='retract'){
     keys(op,op.op==='correct'?['op','target','evidence','text']:['op','target','evidence']);
     const target=claim(lookup(op.target)),evidence=lookup(op.evidence);
     check(target.id!==evidence.id&&target.kind===evidence.kind,'PLAN_EVIDENCE','Evidence must name a separate same-kind record.');
     evidenceClaims.add(evidence.id);
     const text=op.op==='correct'?extractiveText(op,target,evidence):target.text;
     updates.push({op:op.op,target,evidence,text});
   }else fail('PLAN_OPERATION','Unknown operation.');
 }
 for(const id of evidenceClaims)check(!claims.has(id),'PLAN_OVERLAP','A record used as evidence is also modified.');
 for(const item of raw.unresolved){
   keys(item,['refs','reason']);
   shape(Array.isArray(item.refs)&&item.refs.length>=2&&item.refs.length<=16,'Unresolved conflict needs record references.');
   const rs=unique(item.refs.map(lookup));
   shape(rs.length>=2,'Unresolved conflict needs two distinct source records.');
   shape(typeof item.reason==='string'&&item.reason.trim()&&item.reason.length<=300,'Invalid conflict note.');
   conflict(rs);
 }

 // Phase 2: safety guards. A conflict describing only non-identical members
 // of the same proposed merge would be erased by the merge; retain those
 // facts instead. Exact duplicates can safely stand for one another.
 function internalSemanticConflict(members){
   const ids=new Set(members.map(r=>r.id));
   return conflicts.some(rs=>{
     const inside=rs.filter(r=>ids.has(r.id));
     return inside.length>1&&!inside.every(r=>same(inside[0],r));
   });
 }
 const safeMerges=[];
 for(const proposed of merges){
   const group=proposed.members;
   if(!group.every(a=>group.every(b=>compatible(a,b)))||internalSemanticConflict(group))conflict(group);
   else safeMerges.push(proposed);
 }
 const rejected=new Set();
 for(const u of updates){
   const explicit=explicitSupersession(u.target,u.evidence);
   if(!explicit||u.op==='correct'&&explicit!=='replace'){rejected.add(u);conflict([u.target,u.evidence]);}
 }
 // Explicit updates and the evidence supporting them must not settle a
 // simultaneously unresolved question. Propagate that guard independent of
 // model operation ordering. No retracted target can remain an orphan ref.
 let again=true;
 while(again){
   again=false;const mentioned=new Set(conflicts.flatMap(rs=>rs.map(r=>r.id)));
   for(const u of updates){
     if(!rejected.has(u)&&(mentioned.has(u.target.id)||mentioned.has(u.evidence.id))){
       rejected.add(u);conflict([u.target,u.evidence]);again=true;
     }
   }
 }
 const safeUpdates=updates.filter(u=>!rejected.has(u));

 // Phase 3: one merge component per durable change. Start with model-approved
 // semantic groups. Supplement exact matches inside AND outside mixed
 // unresolved groups. Evidence and explicit update targets stay independent.
 // Joining components is allowed only if every member remains compatible and
 // no non-identical unresolved pair would be collapsed.
 const excluded=new Set([...evidenceClaims,...safeUpdates.map(u=>u.target.id)]);
 const componentOf=new Map();
 function assign(component){for(const r of component.members)componentOf.set(r.id,component);}
 for(let i=0;i<safeMerges.length;i++){
   const g=safeMerges[i];assign({keep:g.keep,members:g.members.slice(),priority:i});
 }
 for(const r of snapshot)if(!excluded.has(r.id)&&!componentOf.has(r.id))assign({keep:r,members:[r],priority:Infinity});
 const exactGroups=new Map();
 for(const r of snapshot){
   if(excluded.has(r.id))continue;
   const key=JSON.stringify([r.kind,r.text,relativeTime.test(r.text)?r.validFrom:null]);
   const group=exactGroups.get(key)??[];group.push(r);exactGroups.set(key,group);
 }
 function join(a,b){
   if(a===b)return a;
   const members=[...a.members,...b.members];
   if(!members.every(x=>members.every(y=>compatible(x,y)))||internalSemanticConflict(members)){
     conflict([a.keep,b.keep]);return null;
   }
   const keep=a.priority<=b.priority?a:b;
   const merged={keep:keep.keep,members,priority:keep.priority};assign(merged);return merged;
 }
 for(const group of exactGroups.values()){
   // Two separate safe semantic components may have incompatible qualifiers
   // elsewhere. Don't join those; preserve a visible unresolved relationship.
   for(let i=0;i<group.length;i++){
     for(let j=i+1;j<group.length;j++)join(componentOf.get(group[i].id),componentOf.get(group[j].id));
   }
 }
 // Map all read-only conflict references to active, real stored representatives.
 // Repeating refs/groups is harmless. A group can disappear only when the
 // entire original group was truly exact duplicates.
 const unresolved=[],seen=new Set();
 for(const rs of conflicts){
   const mapped=unique(rs.map(r=>componentOf.get(r.id)?.keep??r));
   if(mapped.length<2){
     check(rs.every(r=>same(rs[0],r)),'PLAN_OVERLAP','A merge would erase an unresolved nonduplicate conflict.');
     continue;
   }
   const ids=mapped.map(r=>r.id),key=JSON.stringify(ids.slice().sort());
   if(seen.has(key))continue;
   seen.add(key);unresolved.push({ids,reason:SAFE_CONFLICT});
 }
 shape(unresolved.length<=64,'Too many distinct unresolved groups.');

 // Phase 4: materialize once per actual ID. All provenance uses real record
 // IDs/revisions, never transient short aliases returned by the provider.
 const add=(r,text,state,source)=>{
   const next={...r,revision:r.revision+1,state,text,validFrom:state==='active'?at:r.validFrom,validTo:state==='active'?null:at,updatedAt:at,source};
   const prev=state==='active'?{...r,validTo:at,state:'superseded'}:r;
   rows.push({table:'revisions',key:revisionKey(r.id,r.revision),value:prev},{table:'revisions',key:revisionKey(r.id,next.revision),value:next},{table:'records',key:r.id,value:next});
 };
 for(const g of new Set(componentOf.values())){
   if(g.members.length<2)continue;
   const keep=g.keep,others=g.members.filter(r=>r.id!==keep.id);
   add(keep,keep.text,'active',{...keep.source,maintenance:'merge',evidenceRefs:[...(keep.source.evidenceRefs??[]),...others.map(ref)]});
   for(const r of others)add(r,r.text,'retracted',{...r.source,maintenance:'merged-into',target:ref(keep)});
 }
 for(const u of safeUpdates){
   if(u.op==='correct')add(u.target,u.text,'active',{...u.target.source,maintenance:'correction',evidence:ref(u.evidence)});
   else add(u.target,u.text,'retracted',{...u.target.source,maintenance:'retraction',evidence:ref(u.evidence)});
 }
 check(new Set(rows.map(row=>row.table+':'+row.key)).size===rows.length,'PLAN_OVERLAP','Overlapping durable changes.');
 return {rows,unresolved,changed:rows.filter(x=>x.table==='records').length};
}