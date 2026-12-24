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


export function prepareHistoryMatch(input){
  const phrase=literal(input).trim().replace(/\s+/gu,' ');
  const framed=phrase.replace(/(?:之前|上次|先前|以前)(?:在会话中|在对话中)?(?:聊过|讨论过|提到过|提过|说过)|请(?:说明|给出|提供)(?:一下)?(?:原文)?依据|(?:请问|请告诉我|帮我查找|是什么|是多少号|是多少)/gu,' ');
  const words=framed.replace(STOP_PHRASES_RE,' ').match(/[\p{Script=Han}]+|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_-])+/gu)??[];
  // Chinese and adjacent numerals/names are distinct anchors. Preserve
  // exact phrase fallback for punctuation-sensitive identifiers.
  const terms=[...new Set(words.filter(x=>!EN_STOP.has(x)))];
  const important=terms.filter(t=>!labels.has(t)), strict=important.length?important:terms;
  return {phrase,terms,strict,key:JSON.stringify([phrase,terms])};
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
  const hits=plan.terms.map(t=>({t,at:hay.indexOf(t)})).filter(h=>h.at>=0);
  const strictHits=hits.filter(h=>plan.strict.includes(h.t));
  // With a missing substantive anchor don't guess. Differently worded
  // generic fields are optional only if the actual named anchors matched.
  if(exact<0&&(!strictHits.length||strictHits.length!==plan.strict.length))return null;
  // Find a compact cluster instead of always quoting the first occurrence
  // (often a heading far away from the actual serial or value).
  let anchor=exact>=0?exact:(strictHits[0]??hits[0]).at,bestSpan=Infinity;
  if(hits.length>1){
    const pivot=strictHits[0]??hits[0];
    for(let at=pivot.at,n=0;at>=0&&n<18;n++,at=hay.indexOf(pivot.t,at+pivot.t.length)){
      let lo=at,hi=at+pivot.t.length,near=0;
      const window=hay.slice(Math.max(0,at-112),at+192),origin=Math.max(0,at-112);
      for(const {t} of hits){const pos=window.indexOf(t);if(pos<0)continue;near++;lo=Math.min(lo,origin+pos);hi=Math.max(hi,origin+pos+t.length)}
      if(near===hits.length&&hi-lo<bestSpan){bestSpan=hi-lo;anchor=lo}
    }
  }
  const pos=originalOffset(body,anchor);
  const start=Math.max(0,pos-44),end=Math.min(body.length,start+248);
  const score=(hits.length/Math.max(plan.terms.length,1))*40+(exact>=0?12:0)+(bestSpan<=192?8:0);
  return {score,excerpt:body.slice(start,end)};
}
