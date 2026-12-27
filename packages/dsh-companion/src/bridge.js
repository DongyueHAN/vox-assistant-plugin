import {randomUUID} from 'node:crypto';
import {makeSpeechPreview} from './speech-preview.js';

export class CompanionBridgeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CompanionBridgeError';
    this.code = code;
  }
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (!Array.isArray(message?.content)) return '';
  return message.content.filter((block) => block?.type === 'text')
    .map((block) => block.text ?? '').join('');
}

function assistantText(event) {
  return messageText(event?.data?.message);
}

const validSessionId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/u.test(id);
// These sources can represent an independent initiating request, rather
// than the ordinary host context that DSH renders as a user/message.
const externalInput=source=>!source?.kind||['user','retry','schedule','webhook','team-message','agent-message','coordinator','goal'].includes(source.kind);
function assertCurrent(signal, isCurrent) {
  if (signal?.aborted) throw new CompanionBridgeError('ABORTED', 'the native voice request was aborted');
  if (isCurrent && isCurrent() !== true) throw new CompanionBridgeError('BINDING_CHANGED', 'the native voice binding is no longer current');
}

/**
 * Reuse a selected ordinary native Session, or keep the independent entry
 * pinned to its companion preset. Neither path replaces the native Loop.
 */
export class CompanionBridge {
  constructor(ctx, {presetId = 'vox-companion', timeoutMs = 120_000} = {}) {
    this.ctx = ctx;
    this.presetId = presetId;
    this.timeoutMs = timeoutMs;
    this.inFlight = new Map();
  }

  _checkAgent(agent, sessionId, bound) {
    if (!agent || String(agent.id) !== sessionId || String(agent.session?.id) !== sessionId ||
        this.ctx.agents.get(sessionId) !== agent) throw new CompanionBridgeError('SESSION_UNAVAILABLE', 'native Session is unavailable');
    const header=agent.session?.header;
    const composed=this.ctx.agentPresets?.composedPreset?.(agent.ctx)??header?.agentPreset??null;
    if (bound ? (!header || header.parentSession || header.parentSessionId || header.origin==='subagent' || !['standard','chat',this.presetId].includes(composed)) : composed!==this.presetId)
      throw new CompanionBridgeError('WRONG_PRESET','the native Session cannot use this companion entry');
    return agent;
  }

  async _resolve(sessionId, {bound=false,signal,isCurrent}={}) {
    assertCurrent(signal,isCurrent);
    if(bound&&!validSessionId(sessionId))throw new CompanionBridgeError('INVALID_SESSION','invalid native Session ID');
    let result;
    try { result=await this.ctx.sessionController.resolveAgent(sessionId); }
    catch { throw new CompanionBridgeError('SESSION_UNAVAILABLE','native Session is unavailable'); }
    assertCurrent(signal,isCurrent);
    if(result?.error)throw new CompanionBridgeError('SESSION_UNAVAILABLE','native Session is unavailable');
    return this._checkAgent(result?.agent??this.ctx.agents.get(sessionId),sessionId,bound);
  }

  async bindConversation({sessionId,signal,isCurrent}) {
    await this._resolve(sessionId,{bound:true,signal,isCurrent});
    return {sessionId};
  }

  async createConversation({route, unique} = {}) {
    const created = await this.ctx.sessionController.create({
      agentPreset: this.presetId, ...(unique ? {sessionId: randomUUID()} : {}),
    });
    const sessionId = String(created.sessionId);
    if (route) {
      const agent = await this._resolve(sessionId);
      if (!agent.model?.select) throw new CompanionBridgeError('MODEL_UNAVAILABLE', 'native model selection unavailable');
      await this.ctx.llm.resolveCallConfig({provider: route.provider, model: route.model});
      agent.model.select({provider: route.provider, model: route.model});
    }
    return {sessionId, agentPreset: created.agentPreset ?? this.presetId};
  }

  async sendText({sessionId, text, requestId = `vox-${randomUUID()}`, mode = 'queue', signal, bound=false, isCurrent, admittedAgent}) {
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new CompanionBridgeError('INVALID_INPUT', 'text must be non-empty');
    }
    const agent = admittedAgent ?? await this._resolve(sessionId,{bound,signal,isCurrent});
    assertCurrent(signal,isCurrent);
    this._checkAgent(agent,sessionId,bound);
    if (agent.status !== 'idle' || (bound && (agent.inbox?.nextTurn?.length || agent.inbox?.nextStep?.length))) {
      throw new CompanionBridgeError('BUSY', 'the companion session is already running a turn; cancel it before sending');
    }
    if (mode !== 'queue' && mode !== 'steer') {
      throw new CompanionBridgeError('INVALID_INPUT', 'mode must be queue or steer');
    }
    await this.ctx.sessionController.prompt({
      requestId,
      sessionId,
      mode,
      content: [{type: 'text', text: text.trim()}],
      clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }, signal ?? new AbortController().signal);
    return {accepted: true, requestId, sessionId};
  }

  async cancel(sessionId) {
    // A Session ID alone is not authority to cancel another native request.
    const flight=this.inFlight.get(sessionId);
    return flight&&!flight.bound?flight.cancelOwned():{accepted:false};
  }

  _waitForTurnEnd(agent, {startSeq, timeoutMs, signal, ownsTurn, preview, onCommitted, isCurrent, mixedTurn}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const offs = [];
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        for (const dispose of offs) dispose();
        fn(value);
      };
      const onAbort = () => finish(reject, new CompanionBridgeError('ABORTED', 'waiting for the companion turn was aborted'));
      const timer = setTimeout(
        () => finish(reject, new CompanionBridgeError('TIMEOUT', 'the companion turn did not commit its end before the timeout')),
        timeoutMs,
      );
      timer.unref?.();
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, {once: true});
      if (preview) offs.push(this.ctx.on('agent/assistant-stream', ({agent:subject,frame}) => {
        if (settled || signal?.aborted || subject !== agent || this.ctx.agents.get(agent.id) !== agent) return;
        try { assertCurrent(signal,isCurrent); preview.frame(frame); } catch (error) { finish(reject,error); }
      }));
      offs.push(this.ctx.on('session/event', (session, event) => {
        if (String(session.id) !== String(agent.id) || event.seq <= startSeq) return;
        if (settled || signal?.aborted || this.ctx.agents.get(agent.id)!==agent) return;
        try {
          assertCurrent(signal,isCurrent);
          if(mixedTurn())throw new CompanionBridgeError('MIXED_TURN','another input joined the native turn; speech detached');
          if(!['assistant/attempt','assistant/message','turn/end'].includes(event.type)||!ownsTurn(event.data?.turn))return;
          if (event.type === 'assistant/attempt') preview?.failed(event.data.turn,event.data.step);
          if (event.type === 'assistant/message') onCommitted?.(event);
          if (event.type === 'turn/end') finish(resolve,event);
        } catch (error) { finish(reject,error); }
      }));
    });
  }

  /**
   * Submit exactly one text turn and wait for DSH's committed turn boundary.
   * Durable text is the result. Optional live speech is strictly request-bound;
   * a retry or replacement can retract only speech not yet sent to the worker.
   */
  async ask({sessionId, text, timeoutMs = this.timeoutMs, signal, requestId = randomUUID(), onText, liveSpeech = false, onRetract, historyContext, waitForIdle = false, cancelOnAbort = false, bound=false, isCurrent}) {
    if (this.inFlight.has(sessionId)) throw new CompanionBridgeError('BUSY', 'companion bridge turn already in progress');
    const flight={bound,cancelOwned:async()=>({accepted:false})};
    this.inFlight.set(sessionId,flight);
    let agent, submitted, ended, offHistory, admission;
    const localAbort = new AbortController();
    const waitSignal = signal ? AbortSignal.any([signal, localAbort.signal]) : localAbort.signal;
    let spoken = '';
    const isAnswer = (event) => !Array.isArray(event.data?.message?.content)
      || !event.data.message.content.some(part => part?.type === 'tool-call');
    const retract = () => {
      if (!spoken) return;
      if (!onRetract?.()) throw new CompanionBridgeError('STREAM_REPLACED','audio already scheduled; stop this turn');
      spoken='';
    };
    const emit = (full) => {
      assertCurrent(waitSignal,isCurrent);
      if (!onText || full === spoken) return;
      if (!full.startsWith(spoken)) retract();
      if (!full) return;
      const suffix = full.slice(spoken.length);
      spoken = full;
      if (suffix) onText(suffix, full);
    };
    try {
      assertCurrent(waitSignal,isCurrent);
      agent = await this._resolve(sessionId,{bound,signal:waitSignal,isCurrent});
      if (agent.status !== 'idle' || (bound && (agent.inbox?.nextTurn?.length || agent.inbox?.nextStep?.length))) throw new CompanionBridgeError('BUSY','the native Session already has active or queued work');
      if(bound&&historyContext)throw new CompanionBridgeError('INVALID_INPUT','a bound native Session owns its history');
      const startSeq = agent.session.snapshotEvents().at(-1)?.seq ?? -1;
      if (historyContext) {
        if (!agent.ctx?.systemPrompt?.context) throw new CompanionBridgeError('HISTORY_UNAVAILABLE','native scoped history context unavailable');
        offHistory=agent.ctx.systemPrompt.context({name:'vox-acknowledged-history',order:800,
          text:historyContext,interpolate:false});
      }
      // Read durable ownership, including steering input admitted after our
      // turn began. A mixed turn can neither be spoken nor cancelled by us.
      const membership=()=>{
        const turns=new Map();let current;
        for(const row of agent.session.snapshotEvents()){
          if(row.seq<=startSeq)continue;
          if(row.type==='turn/start'){current=row.data?.turn;turns.set(current,{ours:false,foreign:false})}
          if(row.type==='user/message'){
            const entry=turns.get(row.data?.turn??current),source=row.data?.message?.source??row.data?.source;
            if(entry){
              if(source?.kind==='user'&&source.rpcId===requestId)entry.ours=true;
              else if(externalInput(source))entry.foreign=true;
              // DSH persists host-generated runtime-context, skill-catalog
              // and time-context as user/message too; they are not another
              // client's human input and must not mark the turn mixed.
            }
          }
          if(row.type==='turn/end'&&row.data?.turn===current)current=undefined;
        }
        return {turns,current};
      };
      const ownsTurn=turn=>{const entry=membership().turns.get(turn);return Number.isSafeInteger(turn)&&entry?.ours===true&&!entry.foreign};
      const mixedTurn=()=>[...membership().turns.values()].some(entry=>entry.ours&&entry.foreign);
      let cancelled=false;
      flight.cancelOwned=async()=>{
        if(cancelled||this.ctx.agents.get(sessionId)!==agent)return {accepted:false};
        // If a racing web input reached the native admission queue first,
        // remove only our still-pending exact native message on explicit stop.
        // This does not cancel/clear that client's active or queued work.
        const pending=[...(agent.inbox?.nextTurn??[]),...(agent.inbox?.nextStep??[])].find(m=>m?.source?.kind==='user'&&m.source.rpcId===requestId);
        if(pending&&typeof this.ctx.sessionController.updateQueue==='function'){
          try{
            this._checkAgent(agent,sessionId,bound);
            const removed=await this.ctx.sessionController.updateQueue({sessionId,itemId:pending.id,action:{kind:'remove'}});
            if(removed?.accepted===true){cancelled=true;return {accepted:true}}
          }catch{}
        }
        if(agent.status!=='running'||this.ctx.agents.get(sessionId)!==agent)return {accepted:false};
        const {current,turns}=membership(),entry=turns.get(current);
        if(!Number.isSafeInteger(current)||!entry?.ours||entry.foreign||agent.inbox?.nextStep?.some(m=>externalInput(m?.source)&&m?.source?.rpcId!==requestId))return {accepted:false};
        // Both supported native controllers cancel synchronously at admission,
        // preserve inbox, and have no intervening await after the ownership check.
        this._checkAgent(agent,sessionId,bound);cancelled=true;
        const result=await this.ctx.sessionController.cancel({sessionId});
        return {accepted:result?.accepted!==false};
      };
      const preview = liveSpeech && onText ? makeSpeechPreview({ownsTurn,publish:emit,retract}) : null;
      ended = this._waitForTurnEnd(agent, {
        startSeq, timeoutMs, signal: waitSignal, ownsTurn, preview, isCurrent, mixedTurn,
        onCommitted(event) {
          if (isAnswer(event)) emit(assistantText(event));
          else preview?.failed(event.data.turn,event.data.step);
        },
      });
      ended.catch(() => {});
      admission=this.sendText({sessionId,text,requestId,signal:waitSignal,bound,isCurrent,admittedAgent:agent});
      // Surface cancellation/timeout while a controller is still awaiting admission.
      // A successful turn/end must still wait for the admission receipt.
      submitted=await Promise.race([admission,ended.then(()=>admission)]);
      const end = await ended;
      assertCurrent(waitSignal,isCurrent);
      const events = agent.session.snapshotEvents().filter((event) => event.seq > startSeq);
      const turn = end.data?.turn;
      let startAt = 0;
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].type === 'turn/start' && events[i].data?.turn === turn) {
          startAt = events[i].seq;
          break;
        }
      }
      const segment = events.filter((event) => event.seq >= startAt && event.seq <= end.seq);
      const ids = segment.filter(event => event.type === 'user/message')
        .map(event => event.data?.message?.source?.rpcId ?? event.data?.source?.rpcId).filter(Boolean);
      if (!ids.includes(requestId) || !ownsTurn(turn)) throw new CompanionBridgeError('WRONG_TURN', 'native turn did not belong to this request');
      const texts = segment.filter(event => event.type === 'assistant/message' && isAnswer(event))
        .map(assistantText).filter(Boolean);
      const textResult = texts.at(-1) ?? '';
      if (end.data?.reason?.kind === 'completed') emit(textResult);
      // A shared native Session may begin unrelated queued work after our
      // turn/end; do not await its quiescence.
      if (waitForIdle&&!bound) await agent.whenIdle?.();
      assertCurrent(waitSignal,isCurrent);
      return {text: textResult, turn, endReason: end.data?.reason ?? null,
        throughSeq: end.seq, requestId: submitted.requestId};
    } catch (error) {
      localAbort.abort();
      await ended?.catch(() => {});
      const shouldCancel=typeof cancelOnAbort==='function'?cancelOnAbort(signal?.reason,error):cancelOnAbort;
      if(shouldCancel && error?.code!=='MIXED_TURN'){
        // A late admission receipt must not give authority over a different
        // native request. Recheck exact durable ownership at settlement.
        const receipt=await flight.cancelOwned().catch(()=>({accepted:false}));
        if(!receipt.accepted)admission?.then(()=>flight.cancelOwned()).catch(()=>{});
        if(receipt.accepted&&!bound){
          let timer;
          try{await Promise.race([Promise.resolve(agent.whenIdle?.()),new Promise(resolve=>{timer=setTimeout(resolve,2000)})])}
          finally{clearTimeout(timer)}
        }
      }
      throw error;
    } finally {
      offHistory?.();
      this.inFlight.delete(sessionId);
    }
  }
}

export function turnCompleted(result) {
  return result?.endReason?.kind === 'completed';
}
