import {recordedPreset,XIAOZI_PRESET} from './preset.js';

export const DEFAULT_RECEIVER_EPOCH='native-xiaozi-default-v1';

// Explicit overlay must never make a child, delegated, shared or hidden
// conversation an owner receiver. Native ordinary mode is otherwise unchanged.
export function receiverHeaderAllowed(header){
 return !!header&&!header.origin&&!header.parentSession&&!header.parentSessionId&&!header.isSeeded&&!header.delegationDepth&&header.private!==true&&header.hidden!==true&&header.shared!==true&&
   !['private','hidden','shared'].includes(header.visibility);
}
export function nativePrivateHistory(header,events){
 if(recordedPreset(header,events)===XIAOZI_PRESET)return true;
 let preset=header?.agentPreset??null;
 for(const event of events??[]){
  if(event.type==='agent-preset/selected')preset=event.data?.agentPreset??null;
  if(preset===XIAOZI_PRESET&&['turn/start','user/message','assistant/message'].includes(event.type))return true;
 }
 return false;
}
export function receiverPolicy({preset,binding,setting,defaultEnabled=true}){
 const scope=binding?.scope??setting?.scope??'personal';
 const defaulted=!setting;
 const wants=setting?setting.enabled:defaultEnabled&&preset===XIAOZI_PRESET;
 // When a stored explicit receiver setting and its durable binding disagree,
 // do not guess which scope should be injected.
 const consistent=!setting||!!binding&&setting.scope===binding.scope;
 return {enabled:!!preset&&wants&&consistent,scope,defaulted,epoch:setting?.epoch??DEFAULT_RECEIVER_EPOCH,
  fromSeq:setting?.fromSeq??0,explicit:!!setting,everEnabled:!!setting?.everEnabled,consistent};
}