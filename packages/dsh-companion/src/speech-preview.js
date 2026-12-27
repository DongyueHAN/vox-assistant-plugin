// RC.5 publishes transient provider frames separately from durable session events.
// Never use their text for a journal entry or to authorize a tool/action.
export function makeSpeechPreview({ownsTurn, publish, retract}) {
  let current, latest = -1;
  const safeInt = x => Number.isSafeInteger(x) && x >= 0;
  function discard() {
    if (current?.preview) retract();
    current = undefined;
  }
  return {
    frame(frame) {
      if (!frame || !safeInt(frame.revision) || frame.revision <= latest) return;
      if (frame.type === 'start') {
        if (!safeInt(frame.turn) || !safeInt(frame.step) || !ownsTurn(frame.turn) ||
            typeof frame.attemptId !== 'string' || !frame.attemptId) return;
        if (current) discard();
        latest = frame.revision;
        current = {id:frame.attemptId, turn:frame.turn, step:frame.step, index:0,
          preview:'', blocks:new Map(), blocked:false};
        return;
      }
      const a = current;
      if (!a || frame.attemptId !== a.id) return; // A stale attempt cannot advance this cursor.
      if (frame.revision !== latest+1 || frame.index !== a.index) a.blocked = true;
      latest = frame.revision;
      if (frame.type === 'end') {
        if (frame.outcome?.kind !== 'committed' || frame.outcome.eventType !== 'assistant/message') discard();
        else current = undefined; // RC.5 appends assistant/message before sending this end.
        return;
      }
      if (frame.type !== 'chunk') return;
      a.index++;
      const c = frame.chunk;
      if (!c) return;
      if (c.type === 'tool-call-delta' || c.blockType === 'tool-call' || c.block?.type === 'tool-call' ||
          c.type === 'finish' && ['aborted','error'].includes(c.reason?.kind)) {
        a.blocked = true;
        if (a.preview) { retract(); a.preview = ''; }
        return;
      }
      if (a.blocked || !safeInt(c.index)) return;
      if (!a.blocks.has(c.index) && a.blocks.size >= 128) { a.blocked=true; return; }
      if (c.type === 'block-start') {
        if (!a.blocks.has(c.index)) a.blocks.set(c.index,{type:c.blockType,text:'',closed:false});
        return;
      }
      if (!['text-delta','reasoning-delta','block-end'].includes(c.type)) return;
      const type = c.type === 'block-end' ? c.block?.type : c.type === 'text-delta' ? 'text' : 'reasoning';
      const block = a.blocks.get(c.index) ?? {type,text:'',closed:false};
      a.blocks.set(c.index,block);
      if (block.closed || block.type !== type) return;
      if (type !== 'text') { if (c.type === 'block-end') block.closed = true; return; }
      const value = c.type === 'block-end' ? c.block.text : c.text;
      if (typeof value !== 'string') return;
      if (c.type === 'block-end') { block.text=value.slice(0,4096); block.closed=true; }
      else block.text=(block.text+value).slice(0,4096);
      const full = [...a.blocks.values()].filter(b=>b.type==='text').map(b=>b.text).join('').slice(0,4096);
      if (full!==a.preview) { publish(full); a.preview=full; }
      if (full.length===4096) a.blocked=true; // Tail comes from the durable message.
    },
    failed(turn, step) { if (current?.turn===turn && current?.step===step) discard(); },
  };
}
