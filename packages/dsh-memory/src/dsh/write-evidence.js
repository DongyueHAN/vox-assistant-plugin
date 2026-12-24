import {learnUserStatement,ownerUser} from './learn.js';
import {recordedPreset,XIAOZI_PRESET} from './preset.js';

function messageText(message){
 if(typeof message?.content==='string')return message.content;
 return Array.isArray(message?.content)?message.content.filter(x=>x?.type==='text').map(x=>x.text??'').join('\n'):'';
}
// Evaluate only already queued source events, never learn retroactively by
// searching a Session. Pair user/source seq with its own successful turn.
export function writeEvidence(header,events,write){
 const source=write?.source;
 if(!Array.isArray(events)||!source||(header?.id!==undefined&&header.id!==source.sessionId)||!Number.isInteger(source.seq)||!Number.isInteger(source.turn))return 'discard';
 if(recordedPreset(header,events)!==XIAOZI_PRESET||recordedPreset(header,events,source.seq)!==XIAOZI_PRESET)return 'discard';
 const index=events.findIndex(e=>e.seq===source.seq&&e.type==='user/message');
 if(index<0)return 'discard';
 const event=events[index];
 const quote=messageText(event.data),learn=learnUserStatement(quote);
 if(!ownerUser(event.data)||quote!==source.quote||!learn||learn.text!==write.text||learn.kind!==write.kind)return 'discard';
 const start=events.slice(0,index).findLast(e=>e.type==='turn/start'||e.type==='turn/end');
 if(!start||start.type!=='turn/start'||start.data?.turn!==source.turn)return 'discard';
 // Any intervening or subsequent exit from Xiaozi invalidates an outstanding
 // write, even if the preset is selected again before recovery.
 if(events.slice(index+1).some(e=>e.type==='agent-preset/selected'&&e.data?.agentPreset!==XIAOZI_PRESET))return 'discard';
 const end=events.slice(index+1).find(e=>e.type==='turn/end'||e.type==='turn/start');
 if(!end)return 'wait';
 return end.type==='turn/end'&&end.data?.turn===source.turn&&end.data?.reason?.kind==='completed'?'complete':'discard';
}
