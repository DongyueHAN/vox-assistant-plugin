import {isDeepStrictEqual} from 'node:util';
import {PERSONAL_SCOPE as U,assertScope,stableId} from '../core/model.js';

// The host performs compatible schema opening, not semantic data migration.
// Run this once before exposing RPC, prompts or tools. All ordinary row IDs,
// revision keys and references are already domain-global. Never coalesce by text.
const KEY='unified-v6';
export const grantKey=(scope,id)=>stableId('grant',JSON.stringify([scope,id]));
const isOn=g=>g&&g.enabled!==false;
const normalized=r=>r.scope===U?r:{...r,originScope:r.originScope??assertScope(r.scope),scope:U};

function mergeGrants(rows){
  // Retain only the original permission metadata, not session content. On a
  // replay after putting the canonical row but before deleting old rows, the
  // row's originGrants contain the exact old inputs, including an old personal row.
  const originals=new Map();
  for(const g of rows.flatMap(x=>x.originGrants??[x])){
    assertScope(g.scope);
    const prior=originals.get(g.scope);
    if(prior&&!isDeepStrictEqual(prior,g))throw Error('Inconsistent legacy source permissions');
    originals.set(g.scope,g);
  }
  const old=[...originals.values()].sort((a,b)=>a.scope.localeCompare(b.scope));
  const order=[...old].sort((a,b)=>Number(!isOn(b))-Number(!isOn(a))||
    Number(b.mode!=='default')-Number(a.mode!=='default')||b.grantedAt-a.grantedAt||a.scope.localeCompare(b.scope));
  const first=order[0],pins=new Set(old.filter(isOn).map(g=>JSON.stringify([g.workspace,g.cwd])));
  // An old explicit OFF or contradictory identity anchors win over an ON.
  const enabled=old.every(isOn)&&pins.size===1;
  return old.length===1&&first.scope===U?first:{...first,scope:U,enabled,mode:enabled?(first.mode??'manual'):'manual',originGrants:old};
}
export function migrationView(domain){
  const state=domain.table('scopeupgrade').get(KEY);
  return {disabledAssistantCount:state?.reviewSessionIds?.length??0,
    reviewSessionIds:state?.reviewSessionIds??[],review:state?.review??[],dismissed:state?.dismissed??false};
}
export async function dismissMigration(domain){
  const meta=domain.table('scopeupgrade'),state=meta.get(KEY);
  if(state?.phase==='ready'&&!state.dismissed)await meta.put(KEY,{...state,dismissed:true});
}
// Recover the previous version's durable organization decision BEFORE
// invoking this routine. A partially applied old checkpoint cannot race it.
export async function unifyDomain(domain){
  const meta=domain.table('scopeupgrade'),existing=meta.get(KEY);
  if(existing?.phase==='ready')return;
  if(domain.table('maintenance').get('pending'))throw Error('Complete previous maintenance checkpoint before scope migration');
  const grants=domain.table('grants'),bindings=domain.table('bindings'),receivers=domain.table('receivers');
  const sets=new Map();
  for(const [k,row] of grants.entries()){
    const set=sets.get(row.sourceId)??[];set.push([k,row]);sets.set(row.sourceId,set);
  }
  const merged=new Map([...sets].map(([id,set])=>[id,mergeGrants(set.map(([,r])=>r))]));
  let plan=existing;
  if(!plan){
    const review=new Map();
    for(const [id,r] of receivers.entries()){
      const b=bindings.get(id),g=merged.get(id);
      // Native preset defaults without an override retain their virtual
      // source. Ordinary overlay-only sessions never acquire a new grant.
      if(r.enabled&&(!b||r.scope!==b.scope||!(isOn(g)||!g&&b.source==='preset')))review.set(id,{
        id,reason:!b||r.scope!==b.scope?'inconsistent-receiver-binding':'source-not-granted',
        previousAssistantRequested:true,previousSourceEnabled:!!isOn(g),previousScope:r.scope});
    }
    for(const [id,b] of bindings.entries())if(b.source==='preset'&&!receivers.get(id)&&merged.has(id)&&!isOn(merged.get(id)))review.set(id,{id,reason:'native-source-disabled',previousAssistantRequested:true,previousSourceEnabled:false,previousScope:b.scope});
    plan={version:6,phase:'migrating',reviewSessionIds:[...review.keys()].sort(),review:[...review.values()].sort((a,b)=>a.id.localeCompare(b.id)),dismissed:false};
    await meta.put(KEY,plan);
  }
  const review=new Set(plan.reviewSessionIds);
  for(const name of ['records','revisions','candidates','writes','bindings','runs']){
    const table=domain.table(name);
    for(const [key,old] of [...table.entries()])if(old.scope!==U)await table.put(key,normalized(old));
  }
  for(const [id,old] of [...receivers.entries()]){
    const fixed=normalized(old);
    if(review.has(id)&&old.enabled)await receivers.put(id,{...fixed,enabled:false});
    else if(fixed!==old)await receivers.put(id,fixed);
  }
  for(const [id,set] of sets){
    const key=grantKey(U,id),row=merged.get(id),prior=grants.get(key);
    if(!prior||!isDeepStrictEqual(prior,row))await grants.put(key,row);
    for(const [old] of set)if(old!==key)await grants.delete(old);
  }
  // No memory body, host logs, binding IDs, timestamps, model config ledger,
  // forgotten-write tombstones, or prior revision history have been deleted.
  await meta.put(KEY,{...plan,phase:'ready'});
}
