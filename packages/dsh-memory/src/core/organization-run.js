// Durable, owner-visible manual-run metadata. No model output, reasoning,
// provider messages, credentials, session contents or request payloads.
export const RUN_PHASES=['preparing','calling','validating','committing','committed','succeeded','failed','interrupted','unknown'];
export const ACTIVE_PHASES=new Set(['preparing','calling','validating','committing']);
export const SAFE_CONFLICT='证据或限定条件不足，保留原文，等待人工确认。';
const diagnostics=Object.freeze({
  PREPARING:'正在准备模型与当前作用域快照。',
  CALLING:'正在执行已确认的单次模型请求；是否到达供应商尚不能确认。',
  VALIDATING:'已收到完整结果，正在校验 JSON、证据和版本。',
  COMMITTING:'校验通过，正在持久提交。',
  CHECKPOINT_PENDING:'整理已经持久提交；尚有本地检查点待恢复。不要重复提交。',
  SUCCEEDED:'已完成本地整理。',
  LEGACY_UNKNOWN:'旧版仅记录开始时间，无法证明调用或整理结果。未自动重试。',
  INTERRUPTED:'上次宿主退出前未记录整理提交。模型请求可能已发送或计费；未自动重试。',
  COMMIT_UNCERTAIN:'提交状态暂无法确认。请刷新或重启后核对；不要自动重试。',
  REQUEST_CANCELLED:'本次请求已取消，未提交整理结果。',
  TIMEOUT:'本次整理超过等待上限或供应商超时，未提交整理结果。',
  ROUTE_CHANGED:'默认模型已改变，请刷新后重新确认。',
  UNAVAILABLE:'没有可用的默认模型或整理服务。',
  EMPTY_SCOPE:'此作用域没有可整理的有效事实或偏好。',
  SCOPE_TOO_LARGE:'记忆范围超出单次调用预算，请先手动精简。',
  ACCOUNT_SIGN_IN_REQUIRED:'模型账户未登录或登录授权已失效。',
  ACCOUNT_TOKEN_INVALID:'模型账户授权已失效，请在 DSH 设置检查登录状态。',
  MISSING_CREDENTIAL:'该模型未配置可用凭据，请在 DSH 设置检查。',
  QUOTA_EXCEEDED:'供应商报告额度不足，请在 DSH 设置检查。',
  ACCOUNT_QUOTA_EXCEEDED:'模型账户额度不足，请在 DSH 设置检查。',
  UNKNOWN_MODEL:'所选模型不可用或不再被供应商支持。',
  RATE_LIMITED:'供应商限制请求频率，未提交整理结果。',
  AUTH:'供应商拒绝当前模型授权，请在 DSH 检查登录或权限。',
  SERVER:'供应商服务异常，未提交整理结果。',
  NO_ADAPTER:'当前模型的宿主适配器未注册。',
  INVALID_REQUEST:'供应商拒绝这个请求配置，未提交整理结果。',
  REQUEST_EXTENSION:'宿主模型请求扩展准备失败，未提交整理结果。',
  INVALID_PREPARED_CALL:'宿主准备的模型调用配置不一致，未提交整理结果。',
  CONTEXT_WINDOW_EXCEEDED:'供应商报告上下文超出模型容量，未提交整理结果。',
  MALFORMED_RESPONSE:'供应商返回的流式协议不完整或异常，未提交整理结果。',
  CONTENT_REFUSED:'模型拒绝返回结果，未提交整理结果。',
  TRANSPORT:'模型通信失败或流被中断，未提交整理结果。',
  MAX_TOKENS:'模型达到输出上限，结果不完整，未提交整理结果。',
  MODEL_OUTPUT:'模型没有返回完整的纯文本整理结果，或尝试调用工具；未提交。',
  INVALID_PLAN:'旧版整理计划校验失败，未提交；具体子原因未记录。',
  JSON_PARSE:'模型正文不是唯一合法 JSON，未提交整理结果。',
  PLAN_SHAPE:'JSON 已解析，但计划字段、嵌套结构或数量不符合约定；未提交。',
  PLAN_REFERENCE:'计划引用不属于本次快照，或 ID／版本不正确；未提交。',
  PLAN_OVERLAP:'计划要求同一记录多次修改、修改证据或抹除未决冲突；未提交。',
  PLAN_OPERATION:'计划包含未知动作或不允许的记录类型组合；未提交。',
  PLAN_EVIDENCE:'更正或撤回动作的证据类型、引用或原文不符合约定；未提交。',
  STALE_SNAPSHOT:'整理期间记忆发生变化；本次建议未提交。',
  PREPARE_FAILED:'准备模型请求失败，未提交整理结果。',
  CALL_FAILED:'模型请求失败，未提交整理结果。',
  STORAGE_FAILED:'本地记忆存储操作失败，请检查运行状态。',
});
export function diagnosis(code){return diagnostics[code]??diagnostics.STORAGE_FAILED}
export function knownDiagnosis(code){return typeof code==='string'&&Object.hasOwn(diagnostics,code)}
export function newRun(scope,at){
 return {ledgerVersion:1,scope,startedAt:at,updatedAt:at,finishedAt:null,phase:'preparing',
  dispatch:'not-started',code:null,diagnostic:diagnosis('PREPARING'),changed:null,unresolved:[],checkpointPending:false,inputCount:null,
  dispatchAt:null,responseAt:null,commitStartedAt:null,failedPhase:null};
}
export function runStage(run,phase,at,extra={}){
 const stamp=Math.max(run.updatedAt,at);
 return {...run,...extra,phase,updatedAt:stamp,diagnostic:diagnosis(phase.toUpperCase()),
  ...(phase==='calling'?{dispatchAt:stamp}:phase==='validating'?{responseAt:stamp}:phase==='committing'?{commitStartedAt:stamp}:{})};
}
export function finishRun(run,phase,code,at,extra={}){
 return {...run,...extra,phase,code:phase==='succeeded'?null:code,diagnostic:diagnosis(code),
  updatedAt:Math.max(run.updatedAt,at),finishedAt:Math.max(run.updatedAt,at),
  failedPhase:phase==='succeeded'?null:ACTIVE_PHASES.has(run.phase)?run.phase:run.failedPhase??null};
}
export function normalizedRun(record){
 if(!record)return null;
 if(record.ledgerVersion===1)return record;
 // The v2 started-only ledger cannot establish even whether a provider was
 // called. Preserve its identity as a terminal unknown/tombstone forever.
 return {...newRun(record.scope,record.startedAt),...(record.originScope?{originScope:record.originScope}:{}),phase:'unknown',dispatch:'unknown',code:'LEGACY_UNKNOWN',diagnostic:diagnosis('LEGACY_UNKNOWN')};
}
export function committedView(run){
 return {...run,phase:'committed',checkpointPending:true,diagnostic:diagnosis('CHECKPOINT_PENDING')};
}