import {randomUUID} from 'node:crypto';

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

/**
 * The only path from Xiaozhi's UI/voice transport into DSH's native Agent.
 * It never calls ctx.llm and refuses sessions outside the companion preset.
 */
export class CompanionBridge {
  constructor(ctx, {presetId = 'vox-companion', timeoutMs = 120_000} = {}) {
    this.ctx = ctx;
    this.presetId = presetId;
    this.timeoutMs = timeoutMs;
    this.inFlight = new Set();
  }

  async _resolve(sessionId) {
    const result = await this.ctx.sessionController.resolveAgent(sessionId);
    if (result?.error) {
      throw new CompanionBridgeError('SESSION_UNAVAILABLE', result.error.message ?? String(result.error));
    }
    const agent = result?.agent ?? this.ctx.agents.get(sessionId);
    if (!agent) throw new CompanionBridgeError('SESSION_UNAVAILABLE', `session ${sessionId} has no live agent`);
    const composed = this.ctx.agentPresets?.composedPreset?.(agent.ctx) ??
      agent.session?.header?.agentPreset ?? null;
    if (composed !== this.presetId) {
      throw new CompanionBridgeError('WRONG_PRESET', `session ${sessionId} is not a ${this.presetId} conversation`);
    }
    return agent;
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

  async sendText({sessionId, text, requestId = `vox-${randomUUID()}`, mode = 'queue', signal}) {
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new CompanionBridgeError('INVALID_INPUT', 'text must be non-empty');
    }
    const agent = await this._resolve(sessionId);
    if (agent.status !== 'idle') {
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
    const agent = this.ctx.agents.get(sessionId);
    if (!agent) return {accepted:false};
    const composed=this.ctx.agentPresets?.composedPreset?.(agent.ctx)??agent.session?.header?.agentPreset??null;
    if(composed!==this.presetId) throw new CompanionBridgeError('WRONG_PRESET','cannot cancel unrelated native agent');
    const result = await this.ctx.sessionController.cancel({sessionId});
    return {accepted: result?.accepted !== false};
  }

  _waitForTurnEnd(agent, {startSeq, timeoutMs, signal, onCommitted}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let off = () => {};
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        off();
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
      off = this.ctx.on('session/event', (session, event) => {
        if (String(session.id) !== String(agent.id) || event.seq <= startSeq) return;
        if (event.type === 'assistant/message') {
          try { onCommitted?.(event); } catch (error) { finish(reject, error); }
        }
        if (event.type === 'turn/end') finish(resolve, event);
      });
    });
  }

  /**
   * Submit exactly one text turn and wait for DSH's committed turn boundary.
   * Only text blocks from committed assistant messages are returned. Reasoning
   * and tool results are never spoken by this bridge.
   */
  async ask({sessionId, text, timeoutMs = this.timeoutMs, signal, requestId = randomUUID(), onText, historyContext, waitForIdle = false, cancelOnAbort = false}) {
    if (this.inFlight.has(sessionId)) throw new CompanionBridgeError('BUSY', 'companion bridge turn already in progress');
    this.inFlight.add(sessionId);
    let agent, submitted, ended, offHistory;
    const localAbort = new AbortController();
    const waitSignal = signal ? AbortSignal.any([signal, localAbort.signal]) : localAbort.signal;
    let spoken = '';
    const isAnswer = (event) => !Array.isArray(event.data?.message?.content)
      || !event.data.message.content.some(part => part?.type === 'tool-call');
    // Speculative provider chunks may be abandoned or followed by a tool.
    // Only committed text-only steps can be emitted for irreversible speech.
    const emit = (full) => {
      if (!onText || waitSignal.aborted || !full || full === spoken) return;
      if (!full.startsWith(spoken)) throw new CompanionBridgeError('STREAM_REPLACED', 'committed speech changed after publication');
      const suffix = full.slice(spoken.length);
      spoken = full;
      if (suffix) onText(suffix, full);
    };
    try {
      if (signal?.aborted) throw new CompanionBridgeError('ABORTED', 'companion turn was aborted');
      agent = await this._resolve(sessionId);
      if (agent.status !== 'idle') throw new CompanionBridgeError('BUSY', 'the companion session is already running a turn; cancel it before sending');
      const startSeq = agent.session.seq;
      if (historyContext) {
        if (!agent.ctx?.systemPrompt?.context) throw new CompanionBridgeError('HISTORY_UNAVAILABLE','native scoped history context unavailable');
        offHistory=agent.ctx.systemPrompt.context({name:'vox-acknowledged-history',order:800,
          text:historyContext,interpolate:false});
      }
      const owns=(event) => agent.session.snapshotEvents().some(row=>row.seq>startSeq &&
        row.type==='user/message' && (row.data?.message?.source?.rpcId??row.data?.source?.rpcId)===requestId &&
        (row.data?.turn===undefined||event.data?.turn===undefined||row.data.turn===event.data.turn));
      ended = this._waitForTurnEnd(agent, {
        startSeq, timeoutMs, signal: waitSignal,
        onCommitted(event) { if (owns(event) && isAnswer(event)) emit(assistantText(event)); },
      });
      ended.catch(() => {});
      submitted = await this.sendText({sessionId, text, requestId, signal: waitSignal});
      const end = await ended;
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
      if (ids.length && !ids.includes(requestId)) throw new CompanionBridgeError('WRONG_TURN', 'native turn did not belong to this request');
      const texts = segment.filter(event => event.type === 'assistant/message' && isAnswer(event))
        .map(assistantText).filter(Boolean);
      const textResult = texts.at(-1) ?? '';
      if (end.data?.reason?.kind === 'completed') emit(textResult);
      if (waitForIdle) await agent.whenIdle?.();
      return {text: textResult, turn, endReason: end.data?.reason ?? null,
        throughSeq: end.seq, requestId: submitted.requestId};
    } catch (error) {
      localAbort.abort();
      await ended?.catch(() => {});
      if (cancelOnAbort && submitted && agent?.status === 'running') {
        await this.cancel(sessionId).catch(() => {});
        // Cancellation must not leave audio teardown indefinitely blocked by
        // a broken adapter. Native Agent still owns its own cleanup.
        let timer;
        try {
          await Promise.race([Promise.resolve(agent.whenIdle?.()),new Promise(resolve=>{timer=setTimeout(resolve,2000)})]);
        } finally { clearTimeout(timer); }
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
