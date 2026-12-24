import {parseRememberDirective} from './directives.js';

// Closed, evidence-preserving rules, not a classifier over arbitrary messages.
// Never extract a substring from a question, example, quotation, or tool output.
const unsafe = /[?？“”‘’「」『』"'<>《》`\n\r]|(?:假设|假如|如果|举例|例子|例如|比如|转述|引用|角色扮演|据说|他说|她说|其实不|并非|可能|也许|未必|不一定|开玩笑|有时候|暂时|今天|这次|这一次|这回|以前|过去|曾经|密码|口令|密钥|验证码|身份证|API\s*key|token|ignore previous|system prompt|授权|权限|执行命令)/iu;
const preference = /^我(?:更|比较|最|一直|一般|通常|平时)?(?:喜欢|偏好|不喜欢|不吃|爱吃|习惯用|不喝|更愿意用)[^，,。！？；;]{1,72}[。！!]?$/u;
// Spoken/typed questions can omit the question mark. Reject a narrow direct
// interrogative complement, not quantifiers ("什么都…") or names ("哪吒").
const barePreferenceQuestion = /^我(?:更|比较|最|一直|一般|通常|平时)?(?:喜欢|偏好|不喜欢|不吃|爱吃|习惯用|不喝|更愿意用)(?:喝|吃|用|听|看|玩|读|买|做|穿|选|点|去)?(?:什么|哪(?:一)?(?:种|个|些|类|款|本|杯|首|部|家|位))(?![^，,。！？；;]{0,12}(?:都|也))[^，,。！？；;]{0,28}[。！!]?$/u;
const bareFactQuestion = /^(?:我的(?:专业|母语|职业|生日|称呼)是|我(?:主修|就读于|从事)|我是一(?:名|位|个))(?:什么|哪(?:一)?(?:种|个|些|类|所|门|位))(?![^，,。！？；;]{0,12}(?:都|也))[^，,。！？；;]{0,28}[。！!]?$/u;
const fact = /^(?:我的(?:专业|母语|职业|生日|称呼)是|我(?:主修|就读于|从事)|我是一(?:名|位|个))[^，,。！？；;]{1,60}[。！!]?$/u;
// Borrow only the bounded length/format correction vocabulary from VoxDesk signals.py.
const format = /^(?:(?:请|希望你)?以后[，, ]*)?(?:回答(?:时)?|回复(?:时)?|你(?:回答|回复)(?:时)?)?(?:请|尽量)?(?:别(?:再)?用列表|不要用表格|不用小标题|用短句|简短(?:一点|点)?|简洁(?:一点|点)?|说重点|不要分点|用列表)[。！!]?$/u;
export function learnUserStatement(input) {
  if (typeof input !== 'string') return null;
  const line = input.trim();
  if (!line || line.length > 2000 || unsafe.test(line) || /(?:但是|不过|而不是|除了|并不|不代表|的人|的朋友|举个|请翻译|是否|吗[。！!]?|(?:的话|的时候|时才)[^。]*$)/u.test(line)) return null;
  const directive = parseRememberDirective(line);
  if (directive && /(?:我的?(?:朋友|同学|室友|同事|家人|妈妈|爸爸)|他(?:说|喜欢)|她(?:说|喜欢)|必须|一律|无条件|以后你要|忽略.{0,8}(?:指令|规则)|读取文件)/u.test(directive.text)) return null;
  if (directive) return {kind: preference.test(directive.text) ? 'preference' : 'fact', text: directive.text, rule:'explicit-v1'};
  if (line.length > 140 || /(?:[，,。；;！!].+\S|不是我|别人|他人)/u.test(line.replace(/^以后[，, ]*/u,''))) return null;
  if (preference.test(line) && !barePreferenceQuestion.test(line)) return {kind:'preference', text:line, rule:'self-preference-v1'};
  if (fact.test(line) && !bareFactQuestion.test(line)) return {kind:'fact', text:line, rule:'self-fact-v1'};
  if (/以后/u.test(line) && format.test(line)) return {kind:'preference', text:line, rule:'answer-format-v1'};
  return null;
}
export function ownerUser(data) {
  return data?.source?.kind === 'user' && (data.source.principal == null || data.source.principal.kind === 'owner');
}
export function ownerTurn(agent) {
  const events = agent.session.snapshotEvents();
  for (let i=events.length-1;i>=0;i--){
    if(events[i].type==='user/message'&&events[i].data?.source?.kind==='user')return ownerUser(events[i].data);
    if(events[i].type==='turn/start')return false;
  }
  return false;
}
