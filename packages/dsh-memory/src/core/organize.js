import {fail, assertText, revisionKey} from './model.js';
import {SAFE_CONFLICT} from './organization-run.js';

// Plan grammar intentionally cannot express file paths, tool calls, creation,
// instructions or hard deletion. Every reference must name the exact snapshot version.
function check(v,msg){if(!v)fail('INVALID_PLAN',msg)}
function keys(o,fields){check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields.slice().sort().join(','),'Unknown or missing plan fields.')}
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

export function planBatch(snapshot,raw,at){
  keys(raw,['operations','unresolved']);
  check(Array.isArray(raw.operations)&&Array.isArray(raw.unresolved)&&raw.operations.length+raw.unresolved.length<=64,'Invalid operation count.');
  const all=new Map(snapshot.map(r=>[r.id,r])), used=new Set(), evidenceUsed=new Set(), rows=[],unresolved=[];
  const lookup=(reference,write=false)=>{
    keys(reference,['id','revision']);
    const r=all.get(reference.id);
    check(r&&Number.isSafeInteger(reference.revision)&&r.revision===reference.revision&&r.state==='active'&&r.kind!=='instruction','Unknown or stale record reference.');
    if(write){check(!used.has(r.id)&&!evidenceUsed.has(r.id),'A record occurs in multiple decisions.');used.add(r.id)}
    return r;
  };
  const add=(r,text,state,source)=>{
    const next={...r,revision:r.revision+1,state,text,validFrom:state==='active'?at:r.validFrom,validTo:state==='active'?null:at,updatedAt:at,source};
    const prev=state==='active'?{...r,validTo:at,state:'superseded'}:r;
    rows.push({table:'revisions',key:revisionKey(r.id,r.revision),value:prev},{table:'revisions',key:revisionKey(r.id,next.revision),value:next},{table:'records',key:r.id,value:next});
  };
  const conflict=rs=>unresolved.push({ids:rs.map(r=>r.id),reason:SAFE_CONFLICT});
  const merge=(keep,others)=>{
    add(keep,keep.text,'active',{...keep.source,maintenance:'merge',evidenceRefs:[...(keep.source.evidenceRefs??[]),...others.map(ref)]});
    for(const r of others)add(r,r.text,'retracted',{...r.source,maintenance:'merged-into',target:ref(keep)});
  };
  for(const op of raw.operations){
    if(op?.op==='merge'){
      keys(op,['op','keep','remove']);const keep=lookup(op.keep,true);
      check(Array.isArray(op.remove)&&op.remove.length>0&&op.remove.length<=32,'Merge needs 1–32 other records.');
      const others=op.remove.map(reference=>lookup(reference,true));check(others.every(r=>r.kind===keep.kind),'Cannot merge different kinds.');
      const group=[keep,...others];
      if(!group.every(a=>group.every(b=>compatible(a,b))))conflict(group);
      else merge(keep,others);
    }else if(op?.op==='correct'||op?.op==='retract'){
      keys(op,op.op==='correct'?['op','target','evidence','text']:['op','target','evidence']);
      const r=lookup(op.target,true), ev=lookup(op.evidence);
      check(r.id!==ev.id&&r.kind===ev.kind,'Evidence must name a different same-kind record.');
      check(!used.has(ev.id),'Evidence is also modified.');
      if(op.op==='correct'){
        const text=assertText(op.text);check(text!==r.text,'Empty correction.');
        check(text===ev.text||text===ev.source.quote,'Correction must quote a stored statement exactly.');
      }
      const explicit=explicitSupersession(r,ev);
      if(!explicit||op.op==='correct'&&explicit!=='replace'){
        check(!evidenceUsed.has(ev.id),'Evidence occurs in multiple decisions.');
        used.add(ev.id);conflict([r,ev]);continue;
      }
      evidenceUsed.add(ev.id);
      if(op.op==='correct')add(r,assertText(op.text),'active',{...r.source,maintenance:'correction',evidence:op.evidence});
      else add(r,r.text,'retracted',{...r.source,maintenance:'retraction',evidence:op.evidence});
    }else fail('INVALID_PLAN','Unknown operation.');
  }
  for(const item of raw.unresolved){
    keys(item,['refs','reason']);check(Array.isArray(item.refs)&&item.refs.length>=2&&item.refs.length<=16,'Unresolved conflict needs record references.');
    const rs=item.refs.map(reference=>lookup(reference,true));
    check(typeof item.reason==='string'&&item.reason.trim()&&item.reason.length<=300,'Invalid conflict note.');
    // Free text from the provider is deliberately NOT persisted in diagnostics.
    if(rs.every(r=>same(rs[0],r)))merge(rs[0],rs.slice(1));else conflict(rs);
  }
  // Exact matches the model omitted are a deterministic supplement within
  // the same manually confirmed, fully validated batch. Never override a
  // mixed conflict or a record used in another decision/evidence.
  const duplicateGroups=new Map();
  for(const r of snapshot){
    if(used.has(r.id)||evidenceUsed.has(r.id))continue;
    const key=JSON.stringify([r.kind,r.text,relativeTime.test(r.text)?r.validFrom:null]);const group=duplicateGroups.get(key)??[];
    group.push(r);duplicateGroups.set(key,group);
  }
  for(const rs of duplicateGroups.values())if(rs.length>1)merge(rs[0],rs.slice(1));
  check(new Set(rows.map(row=>row.table+':'+row.key)).size===rows.length,'Overlapping changes.');
  return {rows,unresolved,changed:rows.filter(x=>x.table==='records').length};
}