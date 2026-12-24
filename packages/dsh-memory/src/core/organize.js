import {fail, assertText, revisionKey} from './model.js';

// Plan grammar intentionally cannot express file paths, tool calls, creation,
// instructions or hard deletion. Every reference must name the exact snapshot version.
function check(v,msg){if(!v)fail('INVALID_PLAN',msg)}
function keys(o,fields){check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields.slice().sort().join(','),'Unknown or missing plan fields.')}
export function planBatch(snapshot,raw,at){
  keys(raw,['operations','unresolved']);
  check(Array.isArray(raw.operations)&&Array.isArray(raw.unresolved)&&raw.operations.length+raw.unresolved.length<=64,'Invalid operation count.');
  const all=new Map(snapshot.map(r=>[r.id,r])), used=new Set(), rows=[];
  const lookup=(ref,write=false)=>{
    keys(ref,['id','revision']);
    const r=all.get(ref.id);
    check(r&&Number.isSafeInteger(ref.revision)&&r.revision===ref.revision&&r.state==='active'&&r.kind!=='instruction','Unknown or stale record reference.');
    if(write){check(!used.has(r.id),'A record occurs in multiple decisions.');used.add(r.id)}
    return r;
  };
  const add=(r,text,state,source)=>{
    const next={...r,revision:r.revision+1,state,text,validFrom:state==='active'?at:r.validFrom,validTo:state==='active'?null:at,updatedAt:at,source};
    const prev=state==='active'?{...r,validTo:at,state:'superseded'}:r;
    rows.push({table:'revisions',key:revisionKey(r.id,r.revision),value:prev},{table:'revisions',key:revisionKey(r.id,next.revision),value:next},{table:'records',key:r.id,value:next});
  };
  for(const op of raw.operations){
    if(op?.op==='merge'){
      keys(op,['op','keep','remove']);const keep=lookup(op.keep,true);
      check(Array.isArray(op.remove)&&op.remove.length>0&&op.remove.length<=32,'Merge needs 1–32 other records.');
      const others=op.remove.map(ref=>lookup(ref,true));check(others.every(r=>r.kind===keep.kind),'Cannot merge different kinds.');
      add(keep,keep.text,'active',{...keep.source,maintenance:'merge',evidenceRefs:[...(keep.source.evidenceRefs??[]),...op.remove]});
      for(const r of others)add(r,r.text,'retracted',{...r.source,maintenance:'merged-into',target:op.keep});
    }else if(op?.op==='correct'||op?.op==='retract'){
      keys(op,op.op==='correct'?['op','target','evidence','text']:['op','target','evidence']);
      const r=lookup(op.target,true), ev=lookup(op.evidence);
      check(r.kind===ev.kind,'Evidence kind mismatch.');
      if(op.op==='correct'){
        const text=assertText(op.text);check(text!==r.text,'Empty correction.');
        check(text===ev.text||text===ev.source.quote,'Correction must quote a stored statement exactly.');
        add(r,text,'active',{...r.source,maintenance:'correction',evidence:op.evidence});
      }else{
        check(r.id!==ev.id,'Retraction requires separate evidence.');
        add(r,r.text,'retracted',{...r.source,maintenance:'retraction',evidence:op.evidence});
      }
    }else fail('INVALID_PLAN','Unknown operation.');
  }
  check(new Set(rows.map(row=>row.table+':'+row.key)).size===rows.length,'Overlapping changes.');
  const unresolved=raw.unresolved.map(item=>{
    keys(item,['refs','reason']);check(Array.isArray(item.refs)&&item.refs.length>=2&&item.refs.length<=16,'Unresolved conflict needs record references.');
    const ids=item.refs.map(ref=>lookup(ref,true).id);
    check(typeof item.reason==='string'&&item.reason.trim()&&item.reason.length<=300,'Invalid conflict note.');
    return {ids,reason:item.reason};
  });
  return {rows,unresolved,changed:rows.filter(x=>x.table==='records').length};
}
