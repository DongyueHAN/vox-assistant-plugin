const LIMIT=240;
const PROMPT='你是小紫，活泼自然的语音伙伴。用用户的语言直接回答，一两句，尽量不超过80字。纯文本，不用列表、链接、表情、代码块或 Markdown。没有权限访问 DSH、用户文件、任务或群组，不要声称查到了。';

const graphemes=new Intl.Segmenter('zh',{granularity:'grapheme'});
const strong=/[。！？!?；;\n]/u, soft=/[，、：,:\s]/u;
const hanWords=new Intl.Segmenter('zh',{granularity:'word'});
const isHan=/\p{Script=Han}/u;
const HAN_LOOKAHEAD=6,HAN_REWIND=12;
export const ZIPVOICE_SAY_MAX=220;
export function validZipVoiceSay(text){
  return typeof text==='string'&&text.isWellFormed()&&[...text.trim()].length<=ZIPVOICE_SAY_MAX;
}
// Only an emergency fallback between two Han graphemes takes this path.
// Never delay a normal punctuation cut or move a protected token boundary.
function hardSpeechCut(buffer,pieces,end,safe,fallback,fallbackIndex){
  const ref=pieces[fallbackIndex],following=pieces[fallbackIndex+1];
  if(!ref||!following||!isHan.test(ref.segment)||!isHan.test(following.segment))return fallback;
  const right=pieces.slice(fallbackIndex+1,fallbackIndex+1+HAN_LOOKAHEAD);
  if(!end&&right.length<HAN_LOOKAHEAD&&!right.some(p=>strong.test(p.segment)||soft.test(p.segment)))
    return 0; // wait for at most six graphemes, a phrase delimiter, or model completion
  const word=hanWords.segment(buffer).containing(fallback);
  // A dictionary boundary is advice, not a parsing or safety guarantee.
  // Adjust only a known whole grapheme close to the existing forced limit.
  if(!word?.isWordLike||word.index>=fallback||word.index<=0||!safe(word.index))return fallback;
  const lo=Math.max(0,fallbackIndex-HAN_REWIND+1);
  return pieces.slice(lo,fallbackIndex+1).some(p=>p.index===word.index)?word.index:fallback;
}
// ASCII tokens may include decimal points, versions, underscores and URLs.
// A shortened trailer at the end of a streaming delta is never split inside.
const tokens=/https?:\/\/[^\s。！？；、，]+|`+|[A-Za-z0-9][A-Za-z0-9_.:+\-/%@]*/giu;
// The cap reuses safe raw boundaries, rather than clipping a normalized
// request after a combining sequence or before a known negation.
function scalarSpeechCut(buffer,pieces,end,safe,edge,index){
  const cut=hardSpeechCut(buffer,pieces,end,safe,edge,index);
  if(!cut||!isHan.test(pieces.find(p=>p.index===cut)?.segment??''))return cut;
  const negative=/(?:不要|不是|不能|不可|不许|不用|不得|并不|尚未|从未|并非|没有|别|不|未|勿|没|无)$/u.exec(buffer.slice(0,cut));
  return negative&&negative.index>0&&safe(negative.index)&&pieces.some(p=>p.index===negative.index)?negative.index:cut;
}
export function sentenceParts(buffer, end=false, limit=Infinity, zipBudget=false){
  const parts=[];
  while(buffer&&parts.length<limit){
    if(buffer.length>4096)throw Error('tts-text-budget');
    const pieces=[...graphemes.segment(buffer)];
    // Protect short known aliases in mixed widths, not arbitrary wide atoms:
    // keeping a very long opaque atom together can exceed the native job cap.
    const aliasMatches=[...buffer.matchAll(latinNarratedTerm)];
    const aliases=aliasMatches.filter(m=>
      Object.hasOwn(zipVoiceTerms,m[0].normalize('NFKC'))&&(narrationAfterColon(narrationTail(buffer,m.index))!==false||
        m[0].normalize('NFKC')==='AI'&&terminalAiLead(narrationTail(buffer,m.index))));
    // Reserve possible expansion from finite pronunciation and value forms.
    // Declined/opaque transformations can only reduce this estimate.
    const aliasGrowth=new Map();
    if(zipBudget)for(const {0:term,index:at} of aliasMatches){
      const key=term.normalize('NFKC');
      const spokenTerm=key==='AI'?'人工智能':zipVoiceTerms[key]; // worst-case expansion, even across a forced wrap
      if(spokenTerm)aliasGrowth.set(at+term.length,Math.max(0,[...spokenTerm].length-[...term].length));
    }
    const markup=[...buffer.matchAll(literalSeamToken)].filter(m=>shortHtmlTail(m[0]));
    const pendingTag=!end&&unfinishedTag.exec(buffer);
    if(pendingTag&&shortHtmlTail(pendingTag[0]))markup.push(pendingTag);
    // These are short value/name spans only. A pending span holds an incomplete
    // streamed range at the seam, not unrelated punctuation or a long atom.
    const quantities=speechQuantityMatches(buffer);
    if(zipBudget)for(const {0:raw,index:at,groups:g} of quantities){
      if(!g.pctSign&&!g.lhs)continue;
      // Exact conservative upper bound even when context later declines it:
      // share the same sign/range/percent spelling as final normalization.
      const size=Math.max(0,[...signedQuantitySpelling(g)].length-[...raw].length);
      const to=at+raw.length;aliasGrowth.set(to,(aliasGrowth.get(to)??0)+size);
    }
    const pendingValue=!end&&zipPendingValue.exec(buffer);
    if(pendingValue)quantities.push(pendingValue);
    const pendingSigned=!end&&pendingSignedQuantity.exec(buffer);
    if(pendingSigned)quantities.push(pendingSigned);
    const spans=[...buffer.matchAll(tokens),...aliases,...markup,...quantities].map(m=>[m.index,m.index+m[0].length]);
    if(zipBudget)spans.push(...negativeNumeralSpans(buffer,end),...exactNameWrapSpans(buffer,end));
    const safe=i=>!spans.some(([lo,hi])=>lo<i&&(i<hi||i===hi&&hi===buffer.length&&!end));
    const pendingLink=pendingSpeechLinkLabel(buffer,end);
    const safeLinkCut=i=>!pendingLink||i<=pendingLink.index;
    const pendingAlias=zipBudget?pendingWideNarratedAlias(buffer,end):null;
    const safeWrapCut=i=>safeLinkCut(i)&&(!pendingAlias||i<=pendingAlias.index);
    let cut=0, natural=0, fallback=0, fallbackIndex=-1,scalarCost=0,scalarEdge=0,scalarIndex=-1;
    const usable=end?pieces.length:Math.max(0,pieces.length-1);
    for(let j=0;j<usable;j++){
      const {segment,index}=pieces[j], next=index+segment.length;
      if(zipBudget){
        scalarCost+=[...segment].length+(aliasGrowth.get(next)??0);
        if(scalarCost>ZIPVOICE_SAY_MAX&&scalarEdge){
          cut=natural||scalarSpeechCut(buffer,pieces,end,safe,scalarEdge,scalarIndex);
          if(cut)cut=keepCppFilenameContext(buffer,cut,end,safe,quantities);
          break;
        }
      }
      if(!safe(next))continue;
      if(zipBudget&&scalarCost<=ZIPVOICE_SAY_MAX&&safeWrapCut(next)){scalarEdge=next;scalarIndex=j}
      if(strong.test(segment)&&!spans.some(([lo,hi])=>lo<=index&&index<hi)){cut=next;break}
      if(j>=29&&soft.test(segment)&&safeLinkCut(next))natural=next;
      if(j<92&&safeWrapCut(next)){fallback=next;fallbackIndex=j}
      if(j>=59&&natural){
        cut=natural;
        if(/[ \t\u3000]/u.test(buffer[natural-1]))cut=keepCppFilenameContext(buffer,cut,end,safe,quantities);
        break;
      }
      if(j>=91&&fallback){
        cut=hardSpeechCut(buffer,pieces,end,safe,fallback,fallbackIndex);
        if(cut)cut=keepCppFilenameContext(buffer,cut,end,safe,quantities);
        break;
      }
    }
    if(!cut&&end)cut=buffer.length;
    if(!cut)break;
    parts.push(buffer.slice(0,cut));buffer=buffer.slice(cut);
  }
  return {parts,buffer};
}
function stripSpeechFormat(text){
  return text.replace(/https?:\/\/[^\s。！？；、，]+/gu,'').replace(/[#+*_~<>\x60]/gu,'')
    .replace(/[\p{Extended_Pictographic}\ufe0f\u200d]/gu,'');
}
export function spoken(text){
  return stripSpeechFormat(text).replace(/\s+/gu,' ').trim();
}
// This sealed Mandarin ZipVoice vocabulary has no phonemes for raw Latin
// acronyms. Known, unambiguous narration terms get a temporary spoken form;
// the caller retains the original visible and archived response.
const zipVoiceTerms=Object.freeze({
  AI:'诶艾',API:'应用程序接口',CPU:'中央处理器',GPU:'图形处理器',
  ASR:'语音识别',TTS:'语音合成',LLM:'大语言模型',
});
const zipVoiceTermPrefixes=new Set(Object.keys(zipVoiceTerms).flatMap(term=>
  Array.from({length:term.length-1},(_,i)=>term.slice(0,i+1))));
function pendingWideNarratedAlias(text,end){
  if(end)return null;
  // Only a short proper prefix from the exact narration dictionary.
  // ASCII atoms already have their own protection; do not group unknown
  // fullwidth identifiers or wait for future punctuation.
  const partial=/[A-ZＡ-Ｚ]{1,8}$/u.exec(text);
  if(!partial||!/[Ａ-Ｚ]/u.test(partial[0])||!zipVoiceTermPrefixes.has(partial[0].normalize('NFKC')))return null;
  const left=narrationTail(text,partial.index),previous=[...left].at(-1)??'';
  if(previous!==':'&&previous!=='：'&&speechIdentifierNeighbor.test(previous))return null;
  return narrationAfterColon(left)===false&&!(partial[0].normalize('NFKC')==='A'&&terminalAiLead(left))?null:partial;
}
const latinNarratedTerm=/(?<![\p{Script=Latin}\p{M}\p{Number}_./\\@%#+=~＿．／＼＠％＃＋＝～－\-])[A-ZＡ-Ｚ]{2,8}(?![\p{Script=Latin}\p{M}\p{Number}_/\\@%#+=~＿／＼＠％＃＋＝～－\-]|[.．][\p{Script=Latin}\p{M}\p{Number}]|[:：][\p{Script=Latin}\p{M}\p{Number}/\\／＼])/gu;
const opaqueSpeechUrl=/(?:https?:\/\/|www\.)[^\s。！？；、，]+/giu;
function zipCodeSpans(raw,markup){
  const spans=[];
  let ticks=markup?.ticks??0,from=ticks?0:null;
  for(const match of raw.matchAll(/`+/gu)){
    const n=match[0].length,at=match.index;
    if(!ticks){ticks=n;from=at;continue}
    if(ticks>=3?n>=ticks:n===ticks){
      spans.push([from,at+n]);ticks=0;from=null;
    }
  }
  if(ticks)spans.push([from,raw.length]);
  if(markup)markup.ticks=ticks;
  return spans;
}
const speechIdentifierNeighbor=/^[\p{Script=Latin}\p{M}\p{Number}_.:/\\@%#+=~＿．：／＼＠％＃＋＝～－\-]/u;
// A colon is normally part of an opaque key/URI. Make an exception only
// for a short, specifically recognized Mandarin narration clause or label.
const colonLead=/[:：]$/u;
const proseLabel=/^(?:(?:最后(?:一个|一項|一项)?|最後(?:一個|一項)?|下一个|下一個|当前(?:的)?|當前(?:的)?|本次(?:的)?|这(?:个|一项)?|這(?:個|一項)?|第[一二三四五六七八九十0-9]+(?:个|個|项|項)?)\s*)?(?:关键词|關鍵詞|关键字|關鍵字|词语|詞語|词|詞|标题|標題|主题|主題|术语|術語|缩写|縮寫|题目|題目|说明|說明|提示|例子|示例|读法|讀法|答案|结论|結論)\s*(?:就是|是|叫作|叫做|写作|寫作|读作|讀作|念作|可以写作|可以讀作|可以读作|应该读作|應該讀作)?$/u;
const proseIntroduction=/^(?:(?:我|他|她|这里|這裡|下面|请|請|现在|現在)?(?:说|說|念|读|讀|复述|複述|復述)|例如|比如|譬如|也就是|它叫|它叫作|它叫做|建议用|建議用|建议使用|建議使用|推荐用|推薦用)$/u;
const colonStructure=/[\[\]{}｛｝［］<>＜＞=/／\\＼@＠\x60]/u;
const colonFields=/(?:密码|密碼|口令|密钥|金鑰|公钥|公開金鑰|凭据|憑據|令牌|账号|帳號|配置|字段|鍵名|键名|参数|參數|协议|協議|网址|網址|链接|連結|路径|路徑|目录|目錄|邮箱|郵箱|设备|設備|端口|地址|命令|主机|主機|模块|模組)/u;
function opaqueNarrationLine(line){
  return /^(?: {4}| {0,3}\t)/u.test(line)||colonStructure.test(line)||/^[ \t\u3000]*(?:#{1,6}[ \t]|>[ \t]|[-*+][ \t]|\d+[.)][ \t])/u.test(line);
}
function narrationTail(text,end=text.length){
  let start=Math.max(0,end-96);
  // Don't introduce an orphan surrogate when retaining only bounded context.
  if(start>0&&/[\uD800-\uDBFF]/u.test(text[start-1])&&/[\uDC00-\uDFFF]/u.test(text[start]))start++;
  return text.slice(start,end);
}
function narrationAfterColon(left,opaqueCarry=false){
  const marker=colonLead.exec(left);
  if(!marker)return null;
  if(opaqueCarry)return false; // a proved structured prefix stays untouched
  const before=left.slice(0,marker.index);
  const line=before.slice(Math.max(before.lastIndexOf('\n'),before.lastIndexOf('\r'))+1);
  if(opaqueNarrationLine(line))return false;
  const clause=line.split(/[。！？；!?;，、,]/u).at(-1).trim();
  if(!clause||colonFields.test(clause))return false;
  if(clause.length<=35)return proseLabel.test(clause)||proseIntroduction.test(clause);
  // A longer plain Han clause may end in a recognized narration label.
  // Do not reinterpret mixed scripts, URI syntax, configuration or code.
  if(!/^[\p{Script=Han}\p{M} \t\u3000]+$/u.test(clause))return false;
  for(let i=Math.max(1,clause.length-18);i<clause.length;i++){
    if(/^(?:关键词|關鍵詞|关键字|關鍵字|词|詞)\s*(?:就是|是)?$/u.test(clause.slice(i)))return true;
  }
  return false;
}
// Stage new adjacent-colon interpretation only outside explicit supported
// literal delimiters. This does not change ordinary acronym behavior inside
// unsupported languages or duplicate the existing backtick protection.
// Existing adjacent-colon exception must not mistake angle/video metadata
// inside a quoted attribute for markup. Delimiter recognition is bounded
// when keeping a short marker together; longer content can still be split.
const shortHtmlTail=(text)=>text.length<=64;
const literalHtml=String.raw`<\/?(?:pre|code)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>`;
const altLiteralMark=new RegExp(String.raw`(?<![~～])(?:~{3,16}|～{3,16})(?![~～])|`+literalHtml,'giu');
const literalSeamToken=new RegExp(String.raw`(?<![~～])(?:~{1,16}|～{1,16})(?![~～])|`+literalHtml,'giu');
// Keep a bounded short opener/closer if a feed stops in whitespace, a
// quoted attribute (including a literal >), or a partial tag name.
const unfinishedTag=/<\/?(?:(?:pre|code)\b(?:[^"'<>]|"[^"]*"|'[^']*')*(?:"[^"]*|'[^']*)?|c(?:o(?:d)?)?|p(?:r)?)?$/iu;
function literalLineTail(raw,prior){
  const after=Math.max(raw.lastIndexOf('\n'),raw.lastIndexOf('\r'))+1;
  return after?raw.slice(after):prior+raw;
}
function colonLiteralSpans(raw,markup,backticks,following){
  const stack=[...(markup?.colonLiterals??[])];
  const spans=[],closes=[],previousLine=markup?.colonLineHead??'';
  let from=stack.length?0:null,overflow=markup?.colonOverflow===true;
  for(const match of raw.matchAll(altLiteralMark)){
    if(overflow)break;
    const text=match[0],at=match.index,tail=stack.at(-1);
    if(!tail&&backticks.some(([lo,hi])=>lo<=at&&at<hi))continue;
    if(text[0]==='~'||text[0]==='～'){
      if(!/^ {0,3}$/u.test(literalLineTail(raw.slice(0,at),previousLine)))continue;
      const marker=text[0],n=text.length;
      const rest=raw.slice(at+n)+following;
      // A closing fence must have no trailing info string. A streamed edge
      // is not evidence of a close before the actual newline arrives.
      if(tail?.marker===marker&&n>=tail.length&&/^[ \t]*(?:\r\n|\r|\n)/u.test(rest))stack.pop();
      else if(!tail){stack.push({marker,length:n});from=at}
    }else if(!tail?.length){
      const tag=text.match(/^<\/?(pre|code)\b/iu)?.[1]?.toLowerCase();
      if(!tag)continue;
      if(text[1]==='/'){if(tail?.marker===tag)stack.pop()}
      else if(!/\/\s*>$/u.test(text)){
        if(stack.length>=8){overflow=true;break}
        if(!tail)from=at;
        stack.push({marker:tag});
      }
    }
    if(!stack.length&&from!==null){
      const after=at+text.length;
      spans.push([from,after]);closes.push(after);from=null;
    }
  }
  if(stack.length||overflow)spans.push([from??0,raw.length]);
  if(markup){
    markup.colonLiterals=stack;markup.colonOverflow=overflow;
    const line=literalLineTail(raw,previousLine);
    markup.colonLineHead=/^ {0,3}$/u.test(line)?line:'#';
  }
  return {spans,closes};
}
// Speech-only corrections for a bounded, explicitly legible quantity/name.
// Unknown product identifiers, source code and ambiguous URL syntax are not
// converted by guessing. Existing caption/history cleanup stays untouched.
const digitValue=String.raw`[0-9０-９]{1,6}(?:[.．][0-9０-９]{1,4})?`;
const pendingDigits=String.raw`(?:[0-9０-９]{1,6}(?:[.．][0-9０-９]{0,4})?)?`;
const valueGap=String.raw`[ \t\u3000]{0,2}`;
const valueUnit=String.raw`(?:毫秒|秒钟|秒鐘|秒|分钟|分鐘|小时|小時|摄氏度|攝氏度|厘米|毫米|千米|公里|米|次|个|個|天|岁|歲|元|度|帧|幀)`;
const speechAtomNeighbor=String.raw`(?:[^\P{L}\p{Script=Han}]|[\p{M}\p{Number}_./:\\@%#+=~\-＿．／：＼＠％＃＋＝～－−])`;
const zipSemanticAtom=new RegExp(String.raw`(?<!${speechAtomNeighbor})(?:(?<rangeFrom>${digitValue})${valueGap}[~～]${valueGap}(?<rangeTo>${digitValue})(?<rangeTail>${valueGap}${valueUnit})|(?<plus>[+＋]${digitValue})(?<plusTail>${valueGap}${valueUnit})|(?<cpp>C\+\+)(?!(?:[^\P{L}\p{Script=Han}]|[\p{M}\p{Number}_/\\@%#+=~:\-＿／＼＠％＃＋＝～：－−]|[.．][\p{L}\p{M}\p{Number}])))`,'gu');
const zipPendingValue=new RegExp(String.raw`(?<!${speechAtomNeighbor})(?:${digitValue}${valueGap}[~～]${valueGap}|[+＋])${pendingDigits}${valueGap}[毫分小厘千公摄攝]?$`,'u');
const signedScalar=String.raw`[+＋\-－−]`;
const signedMarkerNeighbor=String.raw`(?:${speechAtomNeighbor}|[±×÷])`;
const signedQuantityAtom=new RegExp(
  String.raw`(?<!${signedMarkerNeighbor})(?:(?<lhsSign>${signedScalar})?(?<lhs>${digitValue})(?<lhsPct>${valueGap}[%％])?${valueGap}[~～]${valueGap}(?<rhsSign>${signedScalar})?(?<rhs>${digitValue})(?<unitGap>${valueGap})(?<unit>[%％]|${valueUnit})|(?<pctSign>${signedScalar})(?<pct>${digitValue})${valueGap}[%％])`,'gu');
const pendingSignedQuantity=new RegExp(
  String.raw`(?<!${signedMarkerNeighbor})(?:${signedScalar}${pendingDigits}(?:(?:${valueGap}[%％])?${valueGap}[~～]${valueGap}${signedScalar}?${pendingDigits}${valueGap}[毫分小厘千公摄攝]?)?|${digitValue}(?:${valueGap}[%％])?${valueGap}[~～]${valueGap}${signedScalar}?${pendingDigits}${valueGap}[毫分小厘千公摄攝]?)$`,'u');
const signedQuantityIntro=/(?:范围|範圍|区间|區間|温差|溫差|气温|氣溫|温度|溫度|误差|誤差|公差|偏差|延时|延時|延迟|延遲|补偿|補償|湿度|濕度|增幅|降幅|跌幅|涨幅|漲幅|变动率|變動率|变化率|變化率|波动幅度|波動幅度|正负阈值|正負閾值)(?:的?(?:范围|範圍|区间|區間))?$/u;
function signedQuantityMatches(text){
  // Record the original offsets and source fields. Nothing is normalized yet.
  return [...text.matchAll(signedQuantityAtom)].filter(({groups:g})=>
    g.pctSign||(g.lhsSign||g.rhsSign)&&(!g.lhsPct||/^[%％]$/u.test(g.unit)));
}
function speechQuantityMatches(text){
  const signed=signedQuantityMatches(text);
  const scoped=[...text.matchAll(zipSemanticAtom)].filter(m=>
    !signed.some(s=>m.index<s.index+s[0].length&&s.index<m.index+m[0].length));
  return [...signed,...scoped];
}
function signedQuantityWord(g,clause){
  // Without a local measurement cue, +/− may be arithmetic or an identifier.
  if((!unaryQuantityPosition(clause)&&!signedQuantityIntro.test(clause))||
     colonFields.test(clause)||/[±×÷]\s*$/u.test(clause))return null;
  return signedQuantitySpelling(g);
}
function signedQuantitySpelling(g){
  const polarity=s=>s?(/[+＋]/u.test(s)?'正':'负'):'';
  const say=(value,sign,pct)=>polarity(sign)+(pct?'百分之':'')+value.normalize('NFKC');
  if(g.pctSign)return say(g.pct,g.pctSign,true);
  const pct=/^[%％]$/u.test(g.unit);
  return say(g.lhs,g.lhsSign,pct)+'到'+say(g.rhs,g.rhsSign,pct)+(pct?'':g.unitGap+g.unit);
}

const unaryValueIntro=/(?:调成|調成|调整(?:为|到|成)|調整(?:為|到|成)|改(?:为|成)|改為|设为|設為|设成|設成|设置(?:为|成)|設置(?:為|成)|是|为|為|等于|等於|调到|調到|降至|升至|降到|升到|保持在|维持在|維持在|回到|从|從)[ \t\u3000“‘「『]*$/u;
const quantityContinuation=/^(?:[^\P{L}\p{Script=Han}]|[\p{M}\p{Number}_/\\:@%#+=~\-＿／＼：＠％＃＋＝～－−]|[.．][\p{L}\p{M}\p{Number}])/u;
const negativeNumeralCore=new RegExp(String.raw`(?<!${signedMarkerNeighbor})[-－−]${digitValue}`,'gu');
const negativeNumeralUnit=new RegExp('^'+valueGap+valueUnit,'u');
const partialNegativeUnit=/^(?:[ \t\u3000]{1,2}|[ \t\u3000]{0,2}(?:[毫分小厘千公]|[摄攝](?:氏)?))$/u;
function negativeNumeralSpans(text,end){
  // Native seam protection only. Select the longest matched unit first;
  // don't backtrack to a shorter number in a production name or date.
  const spans=[];
  for(const {0:number,index:at} of text.matchAll(negativeNumeralCore)){
    const tail=text.slice(at+number.length);
    const unit=negativeNumeralUnit.exec(tail)?.[0]??(!end&&partialNegativeUnit.test(tail)?tail:'');
    if(!quantityContinuation.test(tail.slice(unit.length)))spans.push([at,at+number.length+unit.length]);
  }
  return spans;
}
const integerOperand=String.raw`[0-9０-９]{1,4}`;
const mathAtomNeighbor=String.raw`(?:[^\P{L}\p{Script=Han}]|[\p{M}\p{Number}_./\\@%#+=~*＊×÷±\-＿．／＼＠％＃＋＝～－−])`;
const spokenMultiply=new RegExp(
  String.raw`(?<!${mathAtomNeighbor})(?<factorA>${integerOperand})${valueGap}[*＊×]${valueGap}(?<factorB>${integerOperand})`,'gu');
const typedMathCue=/(?:计算(?:一下|结果为)?|計算(?:一下|結果為)?|算一下|请算|請算|^(?:真正)?要算的(?:就是|是|为|為)|乘法(?:是|为|為)?|算式(?:是|为|為)?|运算(?:是|为|為)?|運算(?:是|為)?)[ \t\u3000]*(?:[:：][ \t\u3000]*)?[“‘「『]*$/u;
const typedMathEnd=/^[ \t\u3000”’」』]*(?:[。！？；，、,!?;\r\n]|[.．](?![\p{L}\p{M}\p{Number}])|等于|等於|是多少|得出|$)/u;
const typedOpaqueCue=/(?:文件|档案|檔案|路径|路徑|目录|目錄|版本|编号|編號|型号|型號|标签|標籤|名称|名稱|账号|帳號|代码|程式碼|比分|比值|比例|赔率|賠率|密码|密碼)/u;
function typedLine(prefix){return prefix.split(/[\r\n]/u).at(-1);}
// Narrow role grammar, not a dictionary entry: an isolated name or an
// instruction about an identifier is not evidence for changing its reading.
const aiProjectDirection=/^(?:本|这个|這個)?(?:项目|項目)的方向(?:是|为|為)[：:]?$/u;
const aiConversation=/^(?:(?:我(?:们|們)?|你(?:们|們)?|他(?:们|們)?|她(?:们|們)?|大家|(?:我们|我們)团队|团队|團隊|这项工作|這項工作|本项目|本項目|这次|這次)(?:现在|現在|最近|今天|主要|正在|也|很想|想|打算|计划|計劃|決定|决定|開始|开始|在){0,2}(?:研究|学习|學習|了解|关注|關注|采用|採用|使用|应用|應用|用|讨论|討論|探讨|探討|聊聊)|(?:你|您)(?:怎么看|怎麼看|如何看待)|(?:咱们|咱們|我们|我們)(?:来|來)聊聊)$/u;
const aiSpellingCue=/[「」『』“”‘’"'‘’`]|(?:缩写|縮寫|拼写|拼寫|拼作|字母|逐字|逐个|逐個|原样|原樣|原文|不.{0,2}(?:展开|展開)|标识|標識|代号|代號|键名|鍵名|标记|標記|命令|指令|字段|欄位|账号|帳號|文件|檔案|变量|變量|代码|代碼|引号|引號|字段|键值|鍵值)/u;
function terminalAiLead(line){const clause=semanticClause(line);return aiProjectDirection.test(clause)||aiConversation.test(clause);}
function aiLiteralCue(line){return aiSpellingCue.test(line)||colonFields.test(line);}
// A literal heading applies to the immediately following physical line.
// A quote scope is bounded so an unmatched marker cannot poison a turn.
const aiLiteralHeading=/[:：][ \t\u3000]*(?:[「『“‘"'＂＇][ \t\u3000]*)?$/u;
// A few complete imperative/label headings have the same semantics
// without a colon. Only standalone lines count, never prose snippets.
const aiPlainLiteralHeading=/^[ \t\u3000]*(?:(?:请|請)?(?:按字母(?:读|讀|念)|逐字(?:读|讀|念|保留)|(?:原样|原樣)(?:保留|复述|複述|复制|複製|念|读|讀))(?:[ \t\u3000]*(?:下一行|下列文字|以下文字))?|(?:下面|以下|下列)(?:这|這)?(?:一条|一條)?(?:是|为|為)(?:(?:一条|一條|这个|這個)?(?:命令|指令)))[ \t\u3000]*(?:[，,][ \t\u3000]*)?$/u;
const aiQuoteCloser=new Map([['「','」'],['『','』'],['“','”'],['‘','’'],['"','"'],["'","'"],['＂','＂'],['＇','＇']]);
const aiQuoteAtEnd=/^[ \t\u3000]*[。！？!?][ \t\u3000\r\n]*[」』”’"'＂＇]/u;
const aiQuoteScopeLimit=512, aiQuoteDepth=8;
// Only semantic AI expansion is withheld after an incomplete-looking
// physical line. Never delay a TTS job or change its default letter path.
// A blank line, an ended sentence, or an ordinary colon/control closer
// is not this ambiguity signal; explicit literal and quote checks still run.
const aiLineBoundary=/[。！？!?；;.…:：」』”’"'＂＇`）)】\]》〉]$/u;
function aiLastNonWhitespace(text){return /(\S)\s*$/u.exec(text)?.[1]??'';}
function terminalAiLiteralSpans(raw,markup,excluded){
  const old=markup?.aiScope;
  const spans=[];
  let start=0,head=old?.head??'',cue=old?.cue??false,adjacent=old?.adjacent??false,last=old?.last??'';
  for(const nl of raw.matchAll(/\r\n|[\r\n]/gu)){
    if(adjacent)spans.push([start,nl.index]);
    const fragment=raw.slice(start,nl.index),line=head+fragment;
    const finalMark=aiLastNonWhitespace(fragment)||last;
    adjacent=((cue||aiLiteralCue(line))&&aiLiteralHeading.test(line))||aiPlainLiteralHeading.test(line)||
      (finalMark!==''&&!aiLineBoundary.test(finalMark));
    start=nl.index+nl[0].length;head='';cue=false;last='';
  }
  if(adjacent)spans.push([start,raw.length]);
  const tail=head+raw.slice(start);
  const stack=[...(old?.quotes??[])];
  let from=stack.length?0:null,until=old?.remaining??0;
  const close=at=>{spans.push([from,at]);stack.length=0;from=null;until=0;};
  for(const marker of raw.matchAll(/[「」『』“”‘’"＂＇]|(?<!\p{Script=Latin})'|'(?!\p{Script=Latin})/gu)){
    const at=marker.index,ch=marker[0];
    if(stack.length&&at>=until)close(until);
    if(excluded.some(([lo,hi])=>lo<=at&&at<hi))continue;
    if(stack.at(-1)===ch){
      stack.pop();
      if(!stack.length)close(at+ch.length);
      continue;
    }
    const end=aiQuoteCloser.get(ch);
    if(!end||stack.length>=aiQuoteDepth)continue;
    if(!stack.length){from=at;until=at+aiQuoteScopeLimit;}
    stack.push(end);
  }
  if(stack.length){
    if(until<=raw.length)close(until);
    else spans.push([from,raw.length]);
  }
  if(markup)markup.aiScope={head:narrationTail(tail),cue:cue||aiLiteralCue(tail),adjacent,last:aiLastNonWhitespace(raw.slice(start))||last,
    quotes:stack,remaining:stack.length?until-raw.length:0};
  return spans;
}
function typedMathClause(prefix){
  const line=typedLine(prefix),clause=semanticClause(line);
  return !opaqueNarrationLine(line)&&!typedOpaqueCue.test(clause)&&(!clause||typedMathCue.test(clause));
}

const semanticNamePrefix=/(?:文件(?:名(?:称|稱)?)?|檔案|档案|檔名|目录名|目錄名|变量名|變量名|常量名|主机名|主機名|设备名|設備名|键名|鍵名|字段名|欄位名|序列号|序列號|版本号|版本號|型号|型號|编号|編號)(?:\s*(?:就是|是|为|為|叫|叫作|叫做|设为|設為|改成|改为|改為|写为|寫為|写作|寫作|写成|寫成|命名为|命名為|等于|等於|设置为|設置為))?[ \t\u3000“‘「『]*$/u;
const cppNarrationIntro=/(?:使用|采用|採用|用|学习|學習|学|學|了解|介绍|介紹|讨论|討論|练习|練習|试试|試試|尝试|嘗試|掌握|选择|選擇|比较|比較|切换(?:到|成)|切換(?:到|成)|(?:编程|開發|开发|程式設計)?(?:语言|語言)(?:就是|是|为|為|选|選|改成)|(?:我|我们|我們|他|她)?(?:说的是|說的是|提到的是))[ \t\u3000“‘「『]*$/u;
const cppFilenameTail=/^[ \t\u3000]{0,2}[\p{L}\p{M}\p{N}_-]{0,36}[.．][A-Za-zＡ-Ｚａ-ｚ0-9０-９]{1,8}(?![^\P{L}\p{Script=Han}]|[\p{M}\p{N}])/u;
const cppStandaloneTail=/^[ \t\u3000”’」』]*(?:[。！？；!?;，、,.\r\n]|$)/u;
const cppPartialFilename=/^[ \t\u3000]{0,2}[\p{L}\p{M}\p{N}_-]{0,36}(?:[.．][A-Za-zＡ-Ｚａ-ｚ0-9０-９]{0,8})?$/u;
const cppFilenameBegins=/^[ \t\u3000]{0,2}(?:[\p{L}\p{M}\p{N}_.．-]|$)/u;
function keepCppFilenameContext(buffer,cut,end,safe,quantities){
  // No new wait on punctuation. At a hard/space wrap, avoid finalizing a
  // short C++ with a possible filename continuation before the raw next
  // piece can see its stem/extension. The old recognizer still decides it.
  for(const match of quantities){
    const at=match.index,after=at+match[0].length;
    if(!match.groups?.cpp||!at||after>cut||!safe(at)||end&&cut===buffer.length)continue;
    if(cppPartialFilename.test(buffer.slice(after,cut))&&cppFilenameBegins.test(buffer.slice(after)))cut=at;
  }
  return cut;
}
function cppNarration(clause,tail){
  return !cppFilenameTail.test(tail)&&(cppNarrationIntro.test(clause)||!clause&&cppStandaloneTail.test(tail));
}
function semanticClause(prefix){return prefix.split(/[。！？；!?;，、,\r\n]/u).at(-1).trim();}
function unaryQuantityPosition(clause){return !clause||unaryValueIntro.test(clause);}

// Narrow exact-reference fallback: a short plain basename or named
// identifier would lose significant glyphs in stripSpeechFormat. Never ask
// the Mandarin engine to guess a literal spelling.
const exactNameLoss=/[+#*_~]/u;
const knownReferenceExt=/\.(?:txt|md|json|csv|tsv|js|mjs|ts|py|rs|cpp|hpp|c|h|html|css|toml|yaml|yml|xml|ini|log|pdf|png|jpg|zip|sh|bash|zsh|onnx|tar|gz|bz2|xz)$/iu;
const referenceBody=String.raw`[A-Za-z0-9_][A-Za-z0-9_.+#*~\-\p{Script=Han}]{0,43}\.[A-Za-z][A-Za-z0-9]{0,7}`;
const identifierBody=String.raw`[A-Za-z_][A-Za-z0-9_+#*~\-]{2,47}`;
const referenceLeft=/[\p{Script=Latin}\p{M}\p{Number}_.／＼/\\@＠%％#+=~*－−\-]$/u;
const referenceRight=/^(?:[\p{Script=Latin}\p{M}\p{Number}_／＼/\\@＠%％#+=~*－−\-]|[.．:：][\p{Script=Latin}\p{M}\p{Number}])/u;
const referenceScan=new RegExp('(?:'+referenceBody+'|'+identifierBody+')','giu');
const referenceFile=new RegExp('^(?:'+referenceBody+')$','iu');
const referenceLead=/(?:文件(?:名(?:称|稱)?)?|檔案(?:名稱)?|档案|檔名|文件叫|檔案叫)(?:\s*(?:就是|不是|并非|並非|是|为|為|叫|叫作|叫做|写作|寫作|写为|寫為|写成|寫成|改为|改為|命名为|命名為))?$/u;
const referenceAction=/(?:打开|打開|覆盖|覆蓋|读取|讀取|保留|复制|複製|拷贝|删除|刪除|选择|選擇|查看|保存|另存为|另存為|请找|請找)$/u;
const referenceIdentifier=/(?:变量名|變量名|常量名|标识符|識別字|識別符)(?:\s*(?:就是|不是|并非|並非|是|为|為|叫|叫作|叫做|写为|寫為|写作|寫作|写成|寫成|设为|設為|改成|改为|改為|命名为|命名為))?$/u;
const referenceOpaqueLead=/(?:密钥|密鑰|公钥|公鑰|密码|密碼|凭据|憑據|令牌|口令|网址|網址|链接|連結|路径|路徑|邮箱|郵箱|地址|命令|URL|token|secret|password|bearer|mailto|https?|www)/iu;

// Only an explicit file declaration can introduce a Chinese-leading name
// or carry the same intent to one more short basename in a grammatical list.
const declaredFileLead=/(?:文件(?:名(?:称|稱)?)?|档案|檔案(?:名稱)?|檔名)[ \t\u3000]{0,4}(?:就是|不是|并非|並非|写为|寫為|写作|寫作|写成|寫成|叫作|叫做|叫|是|为|為|改为|改為|命名为|命名為|[:：])[ \t\u3000]{0,4}["'“‘「『\x60]?/gu;
const declaredFileAtom=/^[A-Za-z0-9_\p{Script=Han}][A-Za-z0-9_.+#*~\-\p{Script=Han}]{0,43}?\.[A-Za-z][A-Za-z0-9]{0,7}(?![A-Za-z0-9_]|\.[A-Za-z0-9_])/u;
const declaredFileJoin=/^[”’」』"'\x60]?[ \t\u3000]{0,4}(?:以及|和|与|與|及|、|，|,)[ \t\u3000]{0,4}["'“‘「『\x60]?/u;
const hanFileMark=/^\p{Script=Han}{1,16}[+#*_~]/u;
const possibleSpeechDirective=/(?:请|請|别|別|不(?:要|能|许|許|得)|千万|千萬|无需|無需|立即|马上|馬上)/u;
const pendingDeclaredFile=/^[A-Za-z0-9_.+#*~\-\p{Script=Han}]{1,52}$/u;
function declaredFileReferences(raw,prior='',pending=false){
  const full=prior+raw,names=[],wait=[],start=prior.length;
  for(const lead of full.matchAll(declaredFileLead)){
    let at=lead.index+lead[0].length;
    const group=at-start;
    for(let k=0;k<2;k++){
      const rest=full.slice(at);
      const name=declaredFileAtom.exec(rest)?.[0];
      const quoted=/["'“‘「『\x60]$/u.test(full.slice(0,at));
      // Never absorb an interposed Han clause as a basename in an unquoted
      // list, especially a negative instruction after a comma. A declared
      // Han-leading single name needs a clear short stem and no such cue.
      const interposed=name&&/\p{Script=Han}/u.test(name)&&(
        k===1||!quoted&&/^\p{Script=Han}/u.test(name)&&(!hanFileMark.test(name)||possibleSpeechDirective.test(name)));
      if(interposed)break;
      if(!name||referenceRight.test(rest.slice(name.length))){
        if(pending&&at>=start&&pendingDeclaredFile.test(rest)&&exactNameLoss.test(rest))
          wait.push([at-start,raw.length]);
        break;
      }
      if(at>=start)names.push({name,at:at-start,declared:true,group});
      const join=declaredFileJoin.exec(rest.slice(name.length));
      if(!join)break;
      at+=name.length+join[0].length;
    }
  }
  return {names,wait};
}
function referenceAtoms(raw,declared=[]){
  return [...declared,...[...raw.matchAll(referenceScan)]
    .map(m=>({name:m[0],at:m.index}))
    .filter(n=>!declared.some(d=>n.at<d.at+d.name.length&&d.at<n.at+n.name.length))]
    .sort((a,b)=>a.at-b.at);
}

function exactReferenceNames(raw,prior,following,code=[],literal=[]){
  if(!exactNameLoss.test(raw))return [];
  const references=[];
  for(const {name,at,declared=false,group} of referenceAtoms(raw,declaredFileReferences(raw,prior).names)){
    const to=at+name.length;
    if(!exactNameLoss.test(name)||referenceLeft.test(prior+raw.slice(0,at))||referenceRight.test(raw.slice(to)+following))continue;
    if(literal.some(([lo,hi])=>lo<=at&&at<hi))continue;
    const tick=code.find(([lo,hi])=>lo<=at&&at<hi);
    const exactInline=tick&&tick[0]===at-1&&tick[1]===to+1&&raw[at-1]==='\x60'&&raw[to]==='\x60';
    if(tick&&!exactInline)continue;
    const left=prior+raw.slice(0,at);
    const tail=raw.slice(to)+following;
    // Structured, indented or path-like lines stay in their old policy.
    // For a precisely matched inline name, only its opening tick is exempt.
    const leftLine=literalLineTail(exactInline?left.slice(0,-1):left,'');
    if(opaqueNarrationLine(leftLine)||/^\s*\{|\s*["']\s*[:：]\s*["']$/u.test(leftLine))continue;
    const clause=semanticClause(left).replace(/[ \t\u3000:：“‘「『"'`]+$/u,'');
    if(referenceOpaqueLead.test(clause))continue;
    // An exact inline monospace reference still needs an independent cue.
    const file=declared||referenceFile.test(name),named=declared||referenceLead.test(clause);
    // An explicit naming clause can show a bounded unknown extension as a
    // literal without guessing any audible spelling. Do not reinterpret
    // arbitrary dot tokens on sight or pretend a stem is the whole name.
    if(file&&!named&&!knownReferenceExt.test(name)||!file&&/^\p{Script=Han}/u.test(tail))continue;
    const comparing=file&&/(?:别|別|不要|不能|勿)(?:把|将|將)$/u.test(clause)&&
      /^[”’」』"'\x60]?[ \t\u3000]*(?:当成|當成|当作|當作|误认为|誤認為|改成|重命名为|重命名為)/u.test(tail);
    const operating=file&&/(?:请|請|先|别|別|不要)(?:把|将|將)$/u.test(clause)&&
      /^[”’」』"'\x60]?[ \t\u3000]*(?:复制到|複製到|拷贝到|移动到|移動到|另存为|另存為)(?=\p{Script=Han})/u.test(tail);
    if(file ? !named&&!comparing&&!operating&&!referenceAction.test(clause)&&!(!clause&&!exactInline)&&
                  !/^[”’」』"'`]?[ \t\u3000]*(?:这个|這個|那个|那個)?(?:文件|檔案)/u.test(tail)
            : !referenceIdentifier.test(clause)&&!named)continue;
    const action=file&&(comparing||operating||referenceAction.test(clause));
    const extraNoun=/^[”’」』"'\x60]?(?:[ \t\u3000]*)(?:文件|檔案)/u.test(tail);
    const note=action?(extraNoun?'字幕中的':'字幕里的文件'):named||!file?'见字幕':extraNoun?'字幕中的':'文件名见字幕';
    // Select a bounded aside that cannot grow the validated worker request.
    const word=name.length>=note.length+2&&!action&&!extraNoun?'（'+note+'）':name.length>=note.length?note:name.length>=5?'（见字幕）':'见字幕';
    references.push({at,to,word,group});
  }
  return references;
}
function exactNameWrapSpans(text,end){
  if(!exactNameLoss.test(text))return [];
  // Preserve short atoms during artificial wraps, not arbitrary long runs.
  const declared=declaredFileReferences(text,'',!end);
  const names=referenceAtoms(text,declared.names).filter(({name,at})=>exactNameLoss.test(name)&&
    !referenceLeft.test(text.slice(0,at))&&!referenceRight.test(text.slice(at+name.length)));
  const spans=names.map(({name,at})=>[at,at+name.length]).concat(declared.wait);
  if(!end){
    // The extension and a short Han basename suffix may still be arriving.
    const tail=/(?<![\p{Script=Latin}\p{M}\p{Number}_.／＼/\\@＠%％#+=~*－−-])([A-Za-z0-9_][A-Za-z0-9_+#*~\-\p{Script=Han}]{0,42}(?:\.[A-Za-z0-9_]{0,6})?)$/u.exec(text);
    if(tail&&exactNameLoss.test(tail[0]))spans.push([tail.index,text.length]);
  }
  return spans;
}
// The unchanged renderer's compact preview displays up to 108 scalars.
// The full caption and the journal are separate exact text, not this excerpt.
const COMPACT_SENTENCE_SCALARS=108;
function exactReferenceCaption(raw,references,math=[]){
  let at=0,caption='';
  const positions=[],exactNames=new Set(references);
  const spans=[...references,...math].sort((a,b)=>a.at-b.at);
  for(const span of spans){
    caption+=stripSpeechFormat(raw.slice(at,span.at));
    const from=caption.length;
    caption+=raw.slice(span.at,span.to);
    // Names still decide whether a 'see caption' disclosure is truthful.
    // An arithmetic span is kept in the displayed text when visible, but
    // cannot cause a filename to be cropped out of the window.
    if(!references.length||exactNames.has(span))positions.push([from,caption.length]);
    at=span.to;
  }
  caption+=stripSpeechFormat(raw.slice(at));
  const compact=text=>text.replace(/\s+/gu,' ').trim();
  const [first]=positions[0],last=positions.at(-1)[1];
  if([...compact(caption.slice(0,last))].length<=COMPACT_SENTENCE_SCALARS)return {visible:compact(caption),complete:true};
  // Keep all names in view where a contiguous original excerpt will fit.
  // Do not cut an identifier or a grapheme to make it fit.
  if([...compact(caption.slice(first,last))].length<COMPACT_SENTENCE_SCALARS-1){
    const before=[...graphemes.segment(caption.slice(0,first))];
    let start=first,room=COMPACT_SENTENCE_SCALARS-1-[...compact(caption.slice(first,last))].length;
    for(let i=before.length-1;i>=0;i--){
      const n=[...before[i].segment].length;
      if(n>room)break;
      room-=n;start=before[i].index;
    }
    return {visible:(start?'…':'')+compact(caption.slice(start)),complete:true};
  }
  // Widely separated references get an explicitly elided exact-name
  // excerpt; do not imply that this small preview contains the full turn.
  let names='…',count=0;
  for(const [from,to] of positions){
    const name=caption.slice(from,to);
    if([...names,...name,'…'].length>COMPACT_SENTENCE_SCALARS)break;
    names+=name+'…';count++;
  }
  return {visible:names,complete:count===positions.length};
}
function exactReferenceSay(raw,references,compactComplete){
  const notes=[];
  for(let i=0;i<references.length;i++){
    const current=references[i],next=references[i+1];
    // A matched two-file declaration gets one natural explanation, not
    // two unrelated notes. Keep the whole surrounding clause and suffix.
    if(current.group!==undefined&&current.group===next?.group&&
       declaredFileJoin.exec(raw.slice(current.to,next.at))?.[0]===raw.slice(current.to,next.at)){
      const word=compactComplete?'（两个文件名见字幕）':'（两个文件名见完整文字）';
      if([...word].length<=next.to-current.at){
        notes.push({at:current.at,to:next.to,word});i++;continue;
      }
    }
    const word=!compactComplete&&current.to-current.at>=5?'见完整文字':current.word;
    notes.push({...current,word});
  }
  return notes;
}
export function zipVoiceSpoken(raw,clean=spoken(raw),markup,following=''){
  return zipVoiceSpeech(raw,clean,markup,following).speech;
}
export function zipVoiceSpeech(raw,clean=spoken(raw),markup,following=''){
  // Advance markup even when a marker-only or lowercase piece is inaudible.
  const code=zipCodeSpans(raw,markup);
  const literal=colonLiteralSpans(raw,markup,code,following);
  const aiScope=terminalAiLiteralSpans(raw,markup,[...code,...literal.spans]);
  const joinedBefore=markup?.identifier===true;
  const prior=markup?.narrationTail??'',priorOpaque=markup?.narrationOpaque===true,priorAiLiteral=markup?.aiLiteral===true;
  if(markup&&raw){
    markup.identifier=speechIdentifierNeighbor.test([...raw].at(-1)??'');
    const closed=literal.closes.at(-1)??0;
    markup.narrationTail=narrationTail((closed?'':prior)+raw.slice(closed));
    const lineStart=Math.max(closed,Math.max(raw.lastIndexOf('\n'),raw.lastIndexOf('\r'))+1);
    markup.aiLiteral=(!lineStart&&priorAiLiteral)||aiLiteralCue((lineStart?'':prior)+raw.slice(lineStart));
    markup.narrationOpaque=(!lineStart&&priorOpaque)||opaqueNarrationLine((lineStart?'':prior)+raw.slice(lineStart));
  }
  const joinedAfter=speechIdentifierNeighbor.test(following);
  const references=exactReferenceNames(raw,prior,following,code,literal.spans);
  if(!references.length&&!/[A-ZＡ-Ｚ]{2}|[~～+＋%％*＊×]/u.test(raw))return {visible:clean,speech:clean};
  const protectedSpans=[...code,...[...raw.matchAll(opaqueSpeechUrl)].map(m=>[m.index,m.index+m[0].length])];
  const blocks=(spans,at)=>spans.some(([lo,hi])=>lo<=at&&at<hi);
  protectedSpans.push(...references.map(({at,to})=>[at,to]));
  const rewrites=[],mathCaptionSpans=[];
  for(const {0:term,index:at} of raw.matchAll(latinNarratedTerm)){
    // An emergency cut can divide a fullwidth opaque identifier. Do not
    // mistake either fragment for a standalone spoken-domain acronym.
    const closed=literal.closes.findLast(end=>end<=at)??0;
    const prefix=raw.slice(closed,at);
    const colon=narrationAfterColon((closed?'':prior)+prefix,!closed&&priorOpaque&&!/[\r\n]/u.test(prefix));
    // Unquoted, syntactically unambiguous sentence-final AI in ordinary speech only.
    const leftLine=typedLine((closed?'':prior)+prefix);
    const aiTail=raw.slice(at+term.length)+following;
    if(term.normalize('NFKC')==='AI'&&!(!closed&&priorOpaque&&!/[\r\n]/u.test(prefix))&&
       !opaqueNarrationLine(leftLine)&&!aiLiteralCue(leftLine)&&!(!closed&&priorAiLiteral&&!/[\r\n]/u.test(prefix))&&
       !blocks(protectedSpans,at)&&!blocks(literal.spans,at)&&!blocks(aiScope,at)&&terminalAiLead(leftLine)&&
       !aiQuoteAtEnd.test(aiTail)&&(!aiTail||/^[ \t\u3000]*[。！？!?]/u.test(aiTail))){
      rewrites.push({at,to:at+term.length,word:'人工智能'});
      continue;
    }
    const proseTail=colon===true&&/^[:：][ \t\u3000]*\p{Script=Han}/u.test(following);
    if(colon===true&&blocks(literal.spans,at)||
      colon===false||at===0&&joinedBefore&&colon!==true||
      at+term.length===raw.length&&joinedAfter&&!proseTail||
      blocks(protectedSpans,at))continue;
    const word=zipVoiceTerms[term.normalize('NFKC')];
    if(word)rewrites.push({at,to:at+term.length,word});
  }
  for(const {0:atom,index:at,groups} of speechQuantityMatches(raw)){
    const foreign=/[^\P{L}\p{Script=Han}]/u;
    if(at===0&&(joinedBefore||foreign.test([...prior].at(-1)??''))||
      at+atom.length===raw.length&&(joinedAfter||foreign.test([...following][0]??''))||
      blocks(protectedSpans,at)||blocks(literal.spans,at))continue;
    const closed=literal.closes.findLast(end=>end<=at)??0;
    const lineStart=Math.max(closed,Math.max(raw.lastIndexOf('\n',at),raw.lastIndexOf('\r',at))+1);
    const prefix=(lineStart?'':prior)+raw.slice(lineStart,at);
    const currentLine=prefix+raw.slice(at).split(/[\r\n]/u,1)[0];
    const clause=semanticClause(prefix);
    if(!lineStart&&priorOpaque||opaqueNarrationLine(currentLine)||semanticNamePrefix.test(clause))continue;
    // Match the full selected unit before checking its immediate suffix; do
    // not backtrack from a longer unit into an apparent clean boundary.
    const tail=raw.slice(at+atom.length)+following;
    if(groups.cpp?!cppNarration(clause,tail):quantityContinuation.test(tail))continue;
    if(groups.pctSign&&/^[ \t\u3000]{0,2}[~～]/u.test(tail))continue;
    const word=groups.pctSign||groups.lhs?signedQuantityWord(groups,clause):groups.cpp?'西加加':groups.rangeFrom?groups.rangeFrom+'到'+groups.rangeTo+groups.rangeTail:
      unaryQuantityPosition(clause)?'正'+groups.plus.slice(1)+groups.plusTail:null;
    if(word)rewrites.push({at,to:at+atom.length,word});
  }
  for(const {0:atom,index:at,groups:g} of raw.matchAll(spokenMultiply)){
    const to=at+atom.length;
    // Exact file/identifier spans outrank value presentation. Do not
    // reinterpret an expression overlapping any protected literal.
    if(at===0&&joinedBefore&&!/[:：]$/u.test(prior)||
       protectedSpans.some(([lo,hi])=>lo<to&&at<hi)||literal.spans.some(([lo,hi])=>lo<to&&at<hi))continue;
    const closed=literal.closes.findLast(end=>end<=at)??0;
    const start=Math.max(closed,Math.max(raw.lastIndexOf('\n',at),raw.lastIndexOf('\r',at))+1);
    const left=(start?'':prior)+raw.slice(start,at);
    const tail=raw.slice(at+atom.length)+following;
    if(!start&&priorOpaque||!typedMathClause(left)||!typedMathEnd.test(tail))continue;
    rewrites.push({at,to,word:g.factorA.normalize('NFKC')+'乘'+g.factorB.normalize('NFKC')});
    // Show the exact accepted expression, never the cleaned digit merger.
    // The Math choice and speech string are otherwise unchanged.
    mathCaptionSpans.push({at,to});
  }
  const {visible,complete}=references.length||mathCaptionSpans.length
    ?exactReferenceCaption(raw,references,mathCaptionSpans):{visible:clean,complete:true};
  rewrites.push(...exactReferenceSay(raw,references,complete));
  if(!rewrites.length)return {visible,speech:clean};
  // Match against original offsets, including protected spans, before edits.
  let expanded=raw;
  for(const {at,to,word} of rewrites.sort((a,b)=>b.at-a.at))expanded=expanded.slice(0,at)+word+expanded.slice(to);
  // The service enforces the final native-wire budget. Do not hide a
  // material expansion by silently reverting to the old speakable text.
  return {visible,speech:spoken(expanded)||clean};
}
// HTTP(S) and a standalone www. are opaque speech input. No URL parser,
// dereference, percent decoding, provenance guess or credential reuse.
const speechLinkHead=/https?:\/\/|(?<![A-Za-z0-9_.@])www\./iu;
const speechLinkScan=/https?:\/\/|(?<![A-Za-z0-9_.@])www\./giu;
const markdownLinkLead=/(?<![\\!])\[(?<label>[^\[\]\\\r\n]{1,64})\]\((?<angle><)?$/u;
const plainUrlTerminal=/[。！？；、，”’」』]+$/u;
const possibleLinkLabel=/(?<![\\!])\[[^\[\]\\\r\n]{0,64}(?:\](?:\(<?(?<scheme>[A-Za-z:/.]{0,8}))?)?$/u;
function pendingSpeechLinkLabel(raw,end){
  if(end)return null;
  const lead=possibleLinkLabel.exec(raw);
  const scheme=lead?.groups.scheme?.toLowerCase()??'';
  // Reserve only a short plausible label before a forced cut. A plain
  // punctuation-delimited sentence can still finish normally.
  return lead&&['http://','https://','www.'].some(head=>head.startsWith(scheme))?lead:null;
}
export function hasSpeechLink(text){return speechLinkHead.test(text)}
export function speechBeforeLink(raw,slots){
  const first=speechLinkHead.exec(raw);
  if(!first)return {parts:[],buffer:raw};
  const prefix=raw.slice(0,first.index),md=markdownLinkLead.exec(prefix.slice(-96));
  const linkFrom=first.index-(md?.[0].length??(prefix.endsWith('<')?1:0));
  // Confirm the end of already complete safe prose with one lookahead.
  // Then re-partition only that verified prefix with the native budget
  // before releasing it; no URL-adjacent tail or over-cap prefix escapes.
  const trial=sentenceParts(raw.slice(0,linkFrom+1),false);
  let offset=0,proved=0;
  for(const part of trial.parts){
    offset+=part.length;
    if(offset>linkFrom)break;
    if(strong.test(part.at(-1)??''))proved=offset;
  }
  if(!proved)return {parts:[],buffer:raw};
  const safe=sentenceParts(raw.slice(0,proved),true,slots,true);
  return {parts:safe.parts,buffer:raw.slice(proved-safe.buffer.length)};
}
function speechLinkCloser(text,start,angle){
  let depth=0;
  // Only a complete bounded Markdown destination, not a general parser.
  for(let i=start;i<text.length;i++){
    const ch=text[i];
    if(/\s/u.test(ch)||ch==='\\'||ch==='<')return -1;
    if(angle){if(ch==='>')return i;continue}
    if(ch==='('){if(++depth>4)return -1}
    else if(ch===')'){if(!depth)return i;depth--}
  }
  return -1;
}
export function protectSpeechLinks(raw,preceding=''){
  let cursor=0,speech='';
  for(const hit of raw.matchAll(speechLinkScan)){
    const at=hit.index,headEnd=at+hit[0].length;
    if(at<cursor)continue;
    const prefix=(preceding+raw.slice(0,at)).slice(-96);
    const md=markdownLinkLead.exec(prefix);
    const angle=!!md?.groups.angle||!md&&prefix.endsWith('<');
    const closer=md||angle?speechLinkCloser(raw,headEnd,angle):-1;
    if(closer>headEnd&&(!md||!angle||raw[closer+1]===')')){
      // Preserve safe label text once, even if its opening was in a prior
      // bounded speech piece. Never copy the opaque destination itself.
      const open=at-(md?.[0].length??1);
      // Never reinterpret only the remaining half of an already emitted
      // verified label: semantic prefixes might have preceded this piece.
      if(md&&open<cursor)return null;
      if(open>=cursor)speech+=raw.slice(cursor,open)+(md?.groups.label??'')+' ';
      else{
        const local=raw.slice(cursor,at);
        speech+=(md?local.replace(/\]\(<?$/u,''):local.replace(/<$/u,''))+' ';
      }
      cursor=closer+(md&&angle?2:1);
      continue;
    }
    // A broken/unsupported explicit wrapper is not a bare URL. In
    // particular, its inside whitespace cannot prove a safe external tail.
    if(md||angle)return null;
    const available=raw.slice(headEnd);
    const space=/[ \t\r\n]+/u.exec(available);
    const to=space?headEnd+space.index:raw.length;
    const token=raw.slice(headEnd,to);
    const terminal=plainUrlTerminal.exec(token)?.[0]??'';
    const body=terminal?token.slice(0,-terminal.length):token;
    if(!body)return null;
    const rest=space?raw.slice(to+space[0].length).trimStart():'';
    const explicitAfter=!!rest;
    const unfinished=/(?:[?&#=@:]|%[0-9a-f]?)$/iu.test(body);
    const hanProse=/^[ \t\r\n“‘"'「『（(【\[，、。！？；：.,!?;:]*\p{Script=Han}/u.test(rest);
    // Tabs/newlines can be removed in URL parsing. An unfinished parameter,
    // or a machine-looking continuation after those characters, is not a
    // positively separated spoken tail. Never echo any of that continuation.
    if(explicitAfter&&(unfinished||/[\t\r\n]/u.test(space[0])&&!hanProse))return null;
    // A non-ASCII bare tail without a proved external delimiter might be
    // either an IRI path/query or surrounding prose. Mark incomplete; don't
    // guess that any suffix is safe to speak. Terminal punctuation is stable.
    const possibleEmbeddedProse=/[：。！？；、，][^\r\n]*\p{Script=Han}/u.test(body);
    if(possibleEmbeddedProse||!explicitAfter&&/[^!-~]/u.test(body))return null;
    speech+=raw.slice(cursor,at)+' '+terminal;
    cursor=to;
  }
  return speech+raw.slice(cursor);
}
export function isWorkQuery(text){
  return /(?:待办|日报|哪些会话|哪个会话).{0,18}(?:等我|授权|待办|今天|进度|完成|日报)?/.test(text)
    && !/(?:模板|格式|怎么写|示例|范文)/.test(text);
}
export async function streamReply(config,history,signal,onText){
  const messages=[{role:'system',content:PROMPT},...history.map(text=>({role:'user',content:text}))];
  const body={model:config.model,messages,stream:true,max_tokens:300};
  if(config.deepseek)body.thinking={type:'disabled'};
  const options={method:'POST',redirect:'error',signal,
    headers:{'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify(body)};
  if(config.key)options.headers.Authorization='Bearer '+config.key;
  const res=await fetch(config.endpoint,options);
  if(!res.ok||!res.body||!(res.headers.get('content-type')||'').includes('text/event-stream')){
    await res.body?.cancel().catch(()=>{});
    throw Error(res.status===401||res.status===403?'model-auth':res.status===429?'model-busy':'model-stream');
  }
  const reader=res.body.getReader(), decode=new TextDecoder();
  let carry='', text='', size=0, eventLines=[], ended=false, receivedFinish=false;
  function dispatch(){
    if(!eventLines.length)return;
    const data=eventLines.join('\n');
    eventLines=[];
    if(data==='[DONE]'){ended=true;return}
    const payload=JSON.parse(data);
    if(payload.error)throw Error('model-stream');
    const choice=payload.choices?.[0];
    if(choice?.finish_reason)receivedFinish=true;
    const content=choice?.delta?.content;
    if(typeof content==='string'&&content){
      const remaining=LIMIT-text.length;
      let fragment=content.slice(0,remaining);
      if(/[\uD800-\uDBFF]$/.test(fragment))fragment=fragment.slice(0,-1);
      if(fragment){text+=fragment;onText(fragment,text)}
      if(text.length>=LIMIT-1)ended=true;
    }
  }
  try{
    while(!ended){
      const next=await reader.read();
      if(next.done){
        carry+=decode.decode();
        if(carry.startsWith('data:'))eventLines.push(carry.slice(5).trimStart());
        dispatch();break;
      }
      size+=next.value.byteLength;
      if(size>512*1024)throw Error('model-stream');
      carry+=decode.decode(next.value,{stream:true});
      if(carry.length>120000)throw Error('model-stream');
      for(let nl;(nl=carry.indexOf('\n'))!==-1&&!ended;){
        const line=carry.slice(0,nl).replace(/\r$/,'');
        carry=carry.slice(nl+1);
        if(!line)dispatch();
        else if(line.startsWith('data:'))eventLines.push(line.slice(5).trimStart());
      }
    }
    if(!text.trim()||(!ended&&!receivedFinish))throw Error('model-stream');
    return text.trim();
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
