import {parsePurplePendingCommand} from '../voice/pending-intent.mjs';
import {parsePurpleWorkCommand} from '../voice/work-intent.mjs';

/**
 * Conservative local privacy gate carried over from the legacy DSH route.
 *
 * A voice utterance that looks like a request for private work data never
 * reaches the model. The new companion preset has no workbench tools, so
 * these requests also get a local, honest refusal instead of being sent to
 * the native Agent.
 */
export function privateWorkIntent(utterance){
  const text=utterance.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g,'');
  // Keep direct typed POSTs and old replay pairs behind the same privacy gate.
  // A bare “继续” has no work meaning outside a local reading session.
  if(parsePurpleWorkCommand(utterance))return true;
  const intent=parsePurplePendingCommand(utterance);
  if(intent&&(intent.kind!=='resume'||intent.explicit))return true;
  return /(?:dsh|deepseekharness|待办|待處理|日报|日報|周报|週報|会话|會話|审批|審批|授权|授權|聊天记录|聊天紀錄|工作区|工作區|项目进度|項目進度|项目摘要|工作记录|上下文|聊天历史|文件内容|文件內容|密钥|金鑰|密码|密碼|api\s*key|approval|tasklist|dailyreport|sessionhistory|workspace|credential|password)/u.test(text)
    ||/(?:读取|打开|查看|整理|总结|同步|执行|检查|继续|读一下|读给我).{0,22}(?:项目|仓库|文件|终端|对话|聊天|权限|工具|会议|邮件|代码|进度|任务)/u.test(text);
}
