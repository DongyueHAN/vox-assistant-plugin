import {learnUserStatement,ownerUser} from './learn.js';
import {recordedPreset,XIAOZI_PRESET} from './preset.js';
import {DEFAULT_RECEIVER_EPOCH} from './receiver-policy.js';

function messageText(message){
 if(typeof message?.content==='string')return message.content;
 return Array.isArray(message?.content)?message.content.filter(x=>x?.type==='text').map(x=>x.text??'').join('\n'):'';
}
// Evaluate only already queued source events, never learn retroactively by
// searching a Session. Pair user/source seq with its own successful turn.
export function writeEvidence(header,events,write,{epoch=DEFAULT_RECEIVER_EPOCH,fromSeq=0,explicit=false}={}){
 const source=write?.source;
 if(!Array.isArray(events)||!source||(header?.id!==undefined&&header.id!==source.sessionId)||!Number.isInteger(source.seq)||!Number.isInteger(source.turn))return 'discard';
 // v1-v3 queued rows were only admitted by the default native Xiaozi
 // receiver. An explicit OFF/ON epoch can never revive them.
 const sourceEpoch=source.receiverEpoch??DEFAULT_RECEIVER_EPOCH;
 const sourcePreset=source.receiverPreset??XIAOZI_PRESET;
 if(sourceEpoch!==epoch||source.seq<fromSeq||!sourcePreset||(!explicit&&sourcePreset!==XIAOZI_PRESET))return 'discard';
 if(recordedPreset(header,events)!==sourcePreset||recordedPreset(header,events,source.seq)!==sourcePreset)return 'discard';
 const index=events.findIndex(e=>e.seq===source.seq&&e.type==='user/message');
 if(index<0)return 'discard';
 const event=events[index];
 const quote=messageText(event.data),learn=learnUserStatement(quote);
 if(!ownerUser(event.data)||quote!==source.quote||!learn||learn.text!==write.text||learn.kind!==write.kind)return 'discard';
 const start=events.slice(0,index).findLast(e=>e.type==='turn/start'||e.type==='turn/end');
 if(!start||start.type!=='turn/start'||start.data?.turn!==source.turn||start.seq<fromSeq)return 'discard';
 // An intervening or subsequent composition change invalidates an
 // outstanding write, even if the earlier preset is selected again.
 if(events.slice(index+1).some(e=>e.type==='agent-preset/selected'&&e.data?.agentPreset!==sourcePreset))return 'discard';
 const end=events.slice(index+1).find(e=>e.type==='turn/end'||e.type==='turn/start');
 if(!end)return 'wait';
 return end.type==='turn/end'&&end.data?.turn===source.turn&&end.data?.reason?.kind==='completed'?'complete':'discard';
}