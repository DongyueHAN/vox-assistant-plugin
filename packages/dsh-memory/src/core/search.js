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
  const haystack = normalizeText(text);
  if (!q || !haystack) return {score: 0, coverage: 0, matched: 0, total: 0};
  const terms = queryTerms(q);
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
  return records
    .map((record) => ({record, ...lexicalScore(query, record.text)}))
    .filter((hit) => hit.matched > 0 && hit.coverage >= minCoverage)
    .sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt || a.record.id.localeCompare(b.record.id))
    .slice(0, max)
    .map(({record, score, coverage, matched, total}) => ({record, score, coverage, matched, total}));
}
