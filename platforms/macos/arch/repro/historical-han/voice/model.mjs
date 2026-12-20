const LIMIT=240;
const PROMPT='你是小紫，活泼自然的语音伙伴。用用户的语言直接回答，一两句，尽量不超过80字。纯文本，不用列表、链接、表情、代码块或 Markdown。没有权限访问 DSH、用户文件、任务或群组，不要声称查到了。';

const graphemes=new Intl.Segmenter('zh',{granularity:'grapheme'});
const strong=/[。！？!?；;\n]/u, soft=/[，、：,:\s]/u;
const hanWords=new Intl.Segmenter('zh',{granularity:'word'});
const isHan=/\p{Script=Han}/u;
const HAN_LOOKAHEAD=6,HAN_REWIND=12;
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
const tokens=/https?:\/\/[^\s。！？；、，]+|[A-Za-z0-9][A-Za-z0-9_.:+\-/%@]*/giu;
export function sentenceParts(buffer, end=false, limit=Infinity){
  const parts=[];
  while(buffer&&parts.length<limit){
    if(buffer.length>4096)throw Error('tts-text-budget');
    const pieces=[...graphemes.segment(buffer)];
    const spans=[...buffer.matchAll(tokens)].map(m=>[m.index,m.index+m[0].length]);
    const safe=i=>!spans.some(([lo,hi])=>lo<i&&(i<hi||i===hi&&hi===buffer.length&&!end));
    let cut=0, natural=0, fallback=0, fallbackIndex=-1;
    const usable=end?pieces.length:Math.max(0,pieces.length-1);
    for(let j=0;j<usable;j++){
      const {segment,index}=pieces[j], next=index+segment.length; 
      if(!safe(next))continue;
      if(strong.test(segment)&&!spans.some(([lo,hi])=>lo<=index&&index<hi)){cut=next;break}
      if(j>=29&&soft.test(segment))natural=next;
      if(j<92){fallback=next;fallbackIndex=j}
      if(j>=59&&natural){cut=natural;break}
      if(j>=91&&fallback){cut=hardSpeechCut(buffer,pieces,end,safe,fallback,fallbackIndex);break}
    }
    if(!cut&&end)cut=buffer.length;
    if(!cut)break;
    parts.push(buffer.slice(0,cut));buffer=buffer.slice(cut);
  }
  return {parts,buffer};
}
export function spoken(text){
  return text.replace(/https?:\/\/[^\s。！？；、，]+/gu,'').replace(/[#+*_~<>\x60]/gu,'')
    .replace(/[\p{Extended_Pictographic}\ufe0f\u200d]/gu,'').replace(/\s+/gu,' ').trim();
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
