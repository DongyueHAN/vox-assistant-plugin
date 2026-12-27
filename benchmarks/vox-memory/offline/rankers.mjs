// C3 only. No import from live memory service, no index on disk, no network.
// Evaluate alternative lexical rankers against a caller's synthetic, frozen corpus.
const MAX_SOURCES = 24;
export const MAX_HITS = 8;
export const MAX_EXCERPT = 248;
export const ARM_IDS = ['baseline-strict', 'bm25-bigram', 'rrf-union'];

const byId = (a, b) => a.localeCompare(b);
const literal = value => String(value ?? '').normalize('NFKC').toLowerCase();
const time = value => value == null ? 0 : Number.isFinite(Number(value)) ? Number(value) : Date.parse(value) || 0;
const visible = e => !e.hidden && !e.private && !['private','hidden'].includes(e.visibility);

// This is a deliberately static fixture projection, not a production ACL verifier.
// Dynamic grant/cursor/owner/preset guards are tested by the A1/A2 tool replays.
export function selectCandidates(fixture) {
  if(fixture.receiverOff)return {sourceIds:[],docs:[]};
  const allowed = fixture.sources
    .filter(s => s.granted === true && s.id !== fixture.receiverSessionId &&
      !s.deleted && !s.hidden && !s.private &&
      !['private','hidden','shared'].includes(s.visibility));
  const sources = fixture.sessionId === undefined
    ? [...allowed].sort((a,b) => (Number(b.updatedAt)||1)-(Number(a.updatedAt)||1) || byId(a.id,b.id)).slice(0,MAX_SOURCES)
    : allowed.filter(s => s.id === fixture.sessionId);
  const docs = sources.flatMap(s => {
    // In A1's synthetic RC.5 projection an assistant event is visible
    // only under a preceding visible owner message, exactly as recall.js.
    let owner=false;
    return s.events.flatMap(e=>{
      if(e.role==='user')owner=visible(e);
      if(!owner||!visible(e)||!['user','assistant'].includes(e.role)||typeof e.text!=='string'||!e.text.length)return [];
      return [{sessionId:s.id, seq:e.seq, role:e.role, time:time(e.time ?? e.seq), text:e.text}];
    });
  });
  return {sourceIds:sources.map(s=>s.id), docs};
}

const tie = (a,b) => b.time-a.time || b.seq-a.seq || byId(a.sessionId,b.sessionId);
const sortHits = (a,b) => b.score-a.score || tie(a,b);
const identity = doc => JSON.stringify([doc.sessionId,doc.seq]);
const question = body => /[?？]|(?:是什么|是多少|还记得吗)[。！!]?\s*$/u.test(body.slice(-128));
function asHit(doc, score, excerpt) {
  return {sessionId:doc.sessionId,seq:doc.seq,role:doc.role,time:doc.time,score,excerpt};
}
function clip(hits) {
  return hits.sort(sortHits).slice(0,MAX_HITS);
}

export function baseline(documents, query, matcher) {
  const plan = matcher.prepareHistoryMatch(query);
  if (!query.trim()) return [];
  return documents.flatMap(doc => {
    const m = matcher.historyMatch(plan, doc.text);
    if (!m) return [];
    const ask = question(doc.text);
    return [asHit(doc,m.score+(doc.role === 'user' && !ask ? 3 : 0)-(ask ? 5 : 0), m.excerpt)];
  }).sort(sortHits);
}

// Unicode Han bigrams; singleton Han fallback and alphanumeric word tokens.
// No model, language-specific dictionary, gold-derived stoplist, or external tokenizer.
export function tokenize(text) {
  const terms = [];
  for (const word of literal(text).match(/[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_-])+/gu) ?? []) {
    if (/^\p{Script=Han}+$/u.test(word)) {
      const chars = [...word];
      if (chars.length===1) terms.push(chars[0]);
      else for (let i=0; i+1<chars.length; i++) terms.push(chars[i]+chars[i+1]);
    } else terms.push(word);
  }
  return terms;
}
function termCounts(terms) {
  const counts = new Map();
  for (const t of terms) counts.set(t,(counts.get(t) ?? 0)+1);
  return counts;
}

// Select a genuine contiguous excerpt of the same UTF-16 budget as production.
// No synthesized or joined messages. Try all occurrences bounded at 18/term;
// select excerpt covering the most query IDF mass (ties earliest).
function bestExcerpt(body,terms,weights) {
  const hay = literal(body), starts = new Set();
  for (const t of terms) {
    for (let i=hay.indexOf(t), n=0; i>=0 && n<18; i=hay.indexOf(t,i+Math.max(1,t.length)),n++) {
      // Map normalized location to corresponding original location. NFKC
      // may expand/contract; binary search by original prefix length.
      let pos = i;
      if (hay.length!==body.length || literal(body.slice(0,i)).length!==i) {
        let lo=0,hi=body.length;
        while(lo<hi) {
          const mid=(lo+hi)>>>1;
          if(literal(body.slice(0,mid)).length<i)lo=mid+1;else hi=mid;
        }
        pos=lo;
      }
      starts.add(Math.max(0,Math.min(body.length-MAX_EXCERPT,pos-44)));
    }
  }
  if (!starts.size) return body.slice(0,MAX_EXCERPT);
  let best=0,bestWeight=-1;
  for (const s of starts) {
    const v=literal(body.slice(s,s+MAX_EXCERPT));
    let mass=0;
    for (const t of terms) if(v.includes(t)) mass+=weights.get(t) ?? 0;
    if(mass>bestWeight || mass===bestWeight && s<best) {best=s;bestWeight=mass;}
  }
  return body.slice(best,best+MAX_EXCERPT);
}

export function bm25(documents, query) {
  if (!documents.length) return [];
  const terms=[...new Set(tokenize(query))];
  const collection=documents.map(doc=>{
    const tokens=tokenize(doc.text);
    return {doc,len:tokens.length,tf:termCounts(tokens)};
  });
  const avg=Math.max(1,collection.reduce((sum,d)=>sum+d.len,0)/collection.length);
  const weights=new Map();
  for (const t of terms) {
    const df=collection.reduce((n,d)=>n+(d.tf.has(t)?1:0),0);
    if (df) weights.set(t,Math.log(1+(collection.length-df+0.5)/(df+0.5)));
  }
  const k1=1.2,b=0.75;
  // Keep all positive-score messages for honest fusion ranks even though each
  // arm only *returns* eight. Computing IDF sees only static allowed candidates.
  return collection.flatMap(({doc,len,tf})=>{
    let score=0;
    for(const [t,idf] of weights) {
      const f=tf.get(t)??0;
      if(f)score+=idf*f*(k1+1)/(f+k1*(1-b+b*len/avg));
    }
    return score>0?[asHit(doc,score,bestExcerpt(doc.text,[...weights.keys()],weights))]:[];
  }).sort(sortHits);
}

// Conventional fixed-constant reciprocal-rank fusion, k=60; missing rank
// contributes zero. Source de-dup by immutable (sessionId, seq), never text.
export function reciprocalRankFusion(first, second) {
  const merged=new Map();
  for(const list of [first, second]){
    list.forEach((hit,i)=>{
      const id=identity(hit);
      const old=merged.get(id);
      if(old)old.score+=1/(60+i+1);
      else merged.set(id,{...hit,score:1/(60+i+1)});
    });
  }
  return [...merged.values()].sort(sortHits);
}

function rankArm(arm,docs,query,matcher) {
  if(arm==='baseline-strict')return clip(baseline(docs,query,matcher));
  if(arm==='bm25-bigram')return clip(bm25(docs,query));
  if(arm==='rrf-union')return clip(reciprocalRankFusion(baseline(docs,query,matcher),bm25(docs,query)));
  throw new Error('Unknown offline arm: '+arm);
}

export function runArm(arm,docs,query,matcher) {
  return rankArm(arm,docs,query,matcher).map(({score,...evidence})=>evidence);
}
