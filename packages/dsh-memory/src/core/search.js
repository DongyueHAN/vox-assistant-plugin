const STOP_PHRASES = [
  '记不记得', '还记得', '之前说过', '以前说过', '告诉我', '是不是', '有没有',
  '什么', '怎么', '哪些', '哪个', '记得', '说过', '一下', '我们', '你们',
  '我', '你', '的', '了', '吗', '呢', '啊', '呀', '吧', '嘛', '哦', '嗯',
].sort((a, b) => b.length - a.length);
const STOP_PHRASES_RE = new RegExp(STOP_PHRASES.join('|'), 'gu');
const EN_STOP = new Set([
  'a', 'an', 'the', 'i', 'my', 'me', 'you', 'your', 'do', 'does', 'did', 'is',
  'are', 'was', 'were', 'what', 'which', 'that', 'this', 'to', 'of', 'for',
  'about', 'with', 'and', 'or', 'remember', 'remembered', 'please', 'tell',
]);

export function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
}

export function queryTerms(query) {
  const normalized = normalizeText(query).replace(STOP_PHRASES_RE, ' ');
  const terms = new Set();
  for (const part of normalized.match(/[a-z0-9_]+|[\p{Script=Han}]+/gu) ?? []) {
    if (/^[a-z0-9_]+$/u.test(part)) {
      if (part.length >= 2 && !EN_STOP.has(part)) terms.add(part);
      continue;
    }
    if (part.length === 1) {
      terms.add(part);
    } else {
      terms.add(part);
      for (let i = 0; i < part.length - 1; i++) terms.add(part.slice(i, i + 2));
      for (const char of part) terms.add(char);
    }
  }
  return [...terms];
}

export function lexicalScore(query, text) {
  const q = normalizeText(query);
  return scorePrepared(q, queryTerms(q), text);
}
function scorePrepared(q, terms, text) {
  const haystack = normalizeText(text);
  if (!q || !haystack) return {score: 0, coverage: 0, matched: 0, total: 0};
  if (terms.length === 0) return {score: 0, coverage: 0, matched: 0, total: 0};
  let matched = 0;
  let frequency = 0;
  for (const term of terms) {
    const at = haystack.indexOf(term);
    if (at === -1) continue;
    matched++;
    let cursor = at;
    let count = 0;
    while (cursor !== -1 && count < 3) {
      count++;
      cursor = haystack.indexOf(term, cursor + term.length);
    }
    frequency += Math.min(count, 3);
  }
  const coverage = matched / terms.length;
  const exact = haystack.includes(q) ? 1 : 0;
  // Coverage dominates. Exact phrases and repeated evidence only break ties.
  const score = coverage * 100 + exact * 25 + Math.min(frequency, 12) * 0.25;
  return {score, coverage, matched, total: terms.length};
}

export function searchRecords(records, query, {limit = 8, minCoverage = 0.45} = {}) {
  const max = Math.max(1, Math.min(Number(limit) || 8, 32));
  const q = normalizeText(query), terms = queryTerms(q);
  return records
    .map((record) => ({record, ...scorePrepared(q, terms, record.text)}))
    .filter((hit) => hit.matched > 0 && hit.coverage >= minCoverage)
    .sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt || a.record.id.localeCompare(b.record.id))
    .slice(0, max)
    .map(({record, score, coverage, matched, total}) => ({record, score, coverage, matched, total}));
}


// History is evidence, not semantic memory. Match literal anchors within ONE
// human-visible message. Don't manufacture a fact by joining partial matches
// from different messages; don't elevate a bare "序列号" over a named entity.
const labels=new Set(['序列号','编号','样本编号','实验编号','标记','代号','历史','实验','会话','内容','记录','历史记录','测试','信息','依据','名称','serial','number','code','id','session','history','marker']);
const literal=v=>String(v).normalize('NFKC').toLowerCase();
// Closed attribute vocabulary exercised by the independent development set.
// Unknown entity names, identifiers and values stay literal. A predicate can
// substitute for an attribute only next to an independently matched entity.
// Questions/forms observed in the synthetic real-model pilot. An "存在"
// token by itself is not a location predicate; only the complete bounded
// form with a single entity can use this extra vocabulary.
const naturalLocationTerms=new Set(['存在 哪里','存在 哪儿','存在哪里','存在哪儿','存放在哪里','存放在哪儿','放置']);
const naturalLocationPredicate=/^\s*(?:(?:现在|目前|此前|先前|之前|原来|曾经|已经|一直|仍然|暂时|不再|没有|并未|并不|尚未|未|没|已|被|就|周[一二三四五六日天]|暂定)\s*){0,4}(存放在|存放于|放在|收在|藏在|搁在|摆在|放进|收进|藏进|放到|留在|位于|置于|存于|移至|移到)/u;

const attributes=new Map([
  ...['位置','存放位置','存放地点','放在哪里','放在哪儿','在哪里','在哪儿'].map(x=>[x,'location']),
  ...[...naturalLocationTerms].map(x=>[x,'location']),
  ['数量','quantity'],['负责人','responsible'],['适用','applicable'],
]);
const predicates={
  location:/^\s*(?:(?:现在|目前|此前|先前|之前|原来|曾经|已经|一直|仍然|暂时|不再|没有|并未|并不|尚未|未|没|已|被|就)\s*){0,4}(存放在|存放于|放在|收在|藏在|搁在|摆在|放进|收进|藏进|放到|留在|位于|置于|存于|移至|移到)/u,
  quantity:/^\s*(?:现在|目前|实际)?(共有|共计|合计|总共|共)\s*[一二两三四五六七八九十百千万零\d]+(?:\.\d+)?\s*[箱件个份套台只本支卷张枚组块条人]/u,
  responsible:/^\s*由[\p{Script=Han}·]{1,12}(负责)/u,
  applicable:/^\s*(?:现在|目前)?(仅用于|只用于|适用于|只能用于|不得用于|不适用于|仅限于)/u,
};
export function prepareHistoryMatch(input){
  const phrase=literal(input).trim().replace(/\s+/gu,' ');
  const framed=phrase.replace(/(?:之前|上次|先前|以前)(?:在会话中|在对话中)?(?:聊过|讨论过|提到过|提过|说过)|请(?:说明|给出|提供)(?:一下)?(?:原文)?依据|(?:请问|请告诉我|帮我查找|是什么|是多少号|是多少)/gu,' ');
  const stripped=framed.replace(STOP_PHRASES_RE,' ');
  const words=stripped.match(/[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_-])+/gu)??[];
  // Only collapse a complete location question with one independent
  // subject; do not drop a standalone "存在", a value or another entity.
  if(words.length===3&&words[1]==='存在'&&['哪里','哪儿'].includes(words[2])&&
    /存在\s+(?:哪里|哪儿)\s*[?？]?\s*$/u.test(stripped))words.splice(1,2,words[1]+' '+words[2]);
  // Split an explicit Chinese location question, not an arbitrary compound
  // ending in an attribute (e.g. an unknown "测试位置" identifier).
  const framedWords=words.flatMap(t=>{
    const m=words.length===1
      ?t.match(/^([\p{Script=Han}]{2,}?)(存放在哪里|存放在哪儿|存在哪里|存在哪儿|放在哪里|放在哪儿|在哪里|在哪儿)$/u)
      :t.match(/^([\p{Script=Han}]{2,}?)(放在哪里|放在哪儿|在哪里|在哪儿)$/u);
    return m?[m[1],m[2]]:[t];
  });

  const terms=[...new Set(framedWords.filter(x=>!EN_STOP.has(x)))];
  const important=terms.filter(t=>!labels.has(t)), strict=important.length?important:terms;
  return {phrase,terms,strict,key:JSON.stringify([phrase,terms])};
}
function literalHistoryHits(plan,hay){
  const hits=plan.terms.map(t=>({t,queryTerm:t,at:hay.indexOf(t)})).filter(h=>h.at>=0);
  const strictEntities=hits.filter(h=>plan.strict.includes(h.queryTerm)&&!attributes.has(h.queryTerm)&&
    /[\p{Script=Han}]{2,}|[a-z][a-z0-9_]{1,}/u.test(h.queryTerm));
  if(!strictEntities.length)return hits;
  for(const t of plan.terms){
    const group=attributes.get(t);
    if(!group||hits.some(h=>h.queryTerm===t))continue;
    const natural=naturalLocationTerms.has(t);
    if(natural&&(plan.terms.length!==2||plan.strict.length!==2||strictEntities.length!==1))continue;
    let found=null;
    // Probe at most 18 occurrences per literal anchor, as in compact cluster
    // matching. No arbitrary intervening nouns, clauses or separate messages.
    for(const entity of strictEntities){
      for(let at=entity.at,n=0;at>=0&&n<18;n++,at=hay.indexOf(entity.t,at+entity.t.length)){
        const end=at+entity.t.length,m=hay.slice(end,end+32).match(natural?naturalLocationPredicate:predicates[group]);
        if(m){found={t:hay.slice(at,end+m[0].length),queryTerm:t,at};break}
        if(group==='responsible'){
          const before=hay.slice(Math.max(0,at-32),at),reverse=before.match(/(?:^|[，,。；;：:\s])由[\p{Script=Han}·]{1,12}(负责)$/u);
          if(reverse){found={t:hay.slice(at-reverse[0].length,end),queryTerm:t,at:at-reverse[0].length};break}
        }
      }
      if(found)break;
    }
    if(found)hits.push(found);
  }
  return hits;
}

function originalOffset(body,at){
  // NFKC/case-fold can change UTF-16 offsets. Translate only on uncommon
  // width-changing input and retain original (not normalized) evidence.
  if(at<=0)return 0;
  if(literal(body.slice(0,at)).length===at)return at;
  let lo=0,hi=body.length;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(literal(body.slice(0,mid)).length<at)lo=mid+1;else hi=mid}
  return lo;
}
export function historyMatch(plan,body){
  if(!body||!plan.phrase)return null;
  const hay=literal(body);
  const exact=hay.indexOf(plan.phrase);
  const hits=literalHistoryHits(plan,hay);
  const strictHits=hits.filter(h=>plan.strict.includes(h.queryTerm));
  // With a missing substantive anchor don't guess. Differently worded
  // generic fields are optional only if the actual named anchors matched.
  if(exact<0&&(!strictHits.length||strictHits.length!==plan.strict.length))return null;

  // Find a compact cluster instead of always quoting the first occurrence
  // (often a heading far away from the actual serial or value).
  let anchor=exact>=0?exact:(strictHits[0]??hits[0]).at,bestSpan=Infinity;
  let clusterEnd=anchor+(strictHits[0]??hits[0])?.t.length,bestCue=false;
  if(exact>=0)clusterEnd=anchor+plan.phrase.length;
  if(hits.length>1){
    const pivot=strictHits[0]??hits[0];
    for(let at=pivot.at,n=0;at>=0&&n<18;n++,at=hay.indexOf(pivot.t,at+pivot.t.length)){
      let lo=at,hi=at+pivot.t.length,near=0;
      const origin=Math.max(0,at-112),window=hay.slice(origin,at+192);
      for(const {t} of hits){
        const pos=t===pivot.t?at-origin:window.indexOf(t);
        if(pos<0)continue;near++;lo=Math.min(lo,origin+pos);hi=Math.max(hi,origin+pos+t.length)
      }
      const cue=/^[：:=为是]?\s*(?:已作废|已撤销|已失效|不能再|不再|更正|更新为)/u.test(hay.slice(hi,hi+24));
      if(near===hits.length&&(hi-lo<bestSpan||hi-lo===bestSpan&&cue&&!bestCue)){
        bestSpan=hi-lo;anchor=lo;clusterEnd=hi;bestCue=cue;
      }
    }
  }
  const span=windowFor(body,originalOffset(body,anchor),originalOffset(body,clusterEnd));
  const score=(hits.length/Math.max(plan.terms.length,1))*40+(exact>=0?12:0)+(bestSpan<=192?8:0);
  return {score,excerpt:span.excerpt};
}
function windowFor(body,first,last){
  const cap=248;
  if(body.length<=cap)return {start:0,end:body.length,excerpt:body};
  const boundary=/[。！？!?；;\n\r]/u;
  let start=Math.max(0,Math.min(first-44,body.length-cap));
  // A compact cluster consumes part of the fixed window. Shift right to keep
  // nearby field values, but never cut the first anchor.
  if(Number.isFinite(last))start=Math.min(first,Math.max(start,Math.min(body.length-cap,last+48-cap)));
  // A complete sentence fits? Do not clip an earlier qualification merely
  // because the literal entity first appears more than 44 characters in.
  const left=Math.max(0,first-cap+1);
  let from=first;
  while(from>left&&!boundary.test(body[from-1]))from--;
  if(from===left&&left>0&&!boundary.test(body[from-1]))from=first;
  let to=Math.max(first,last||first);
  while(to<body.length&&to-from<cap&&!boundary.test(body[to]))to++;
  if(to<body.length&&boundary.test(body[to]))to++;
  if(to-from<=cap&&(to===body.length||boundary.test(body[to-1])))start=Math.max(0,Math.min(start,from),Math.min(to-cap,first));
  let end=Math.min(body.length,start+cap);
  // Do not split surrogate pairs in evidence. Coordinates use the exact
  // original visible UTF-16 string (not the normalized search text).
  if(start>0&&/[\udc00-\udfff]/u.test(body[start]))start++;
  if(end<body.length&&/[\udc00-\udfff]/u.test(body[end]))end--;
  return {start,end,excerpt:body.slice(start,end)};
}
