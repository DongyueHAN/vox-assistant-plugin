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

  async createConversation() {
    const created = await this.ctx.sessionController.create({agentPreset: this.presetId});
    return {sessionId: String(created.sessionId), agentPreset: created.agentPreset ?? this.presetId};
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
    const result = await this.ctx.sessionController.cancel({sessionId});
    return {accepted: result?.accepted !== false};
  }

  _waitForTurnEnd(agent, {startSeq, timeoutMs, signal}) {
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
        if (String(session.id) !== String(agent.id)) return;
        if (event.type === 'turn/end' && event.seq > startSeq) finish(resolve, event);
      });
    });
  }

  /**
   * Submit exactly one text turn and wait for DSH's committed turn boundary.
   * Only text blocks from committed assistant messages are returned. Reasoning
   * and tool results are never spoken by this bridge.
   */
  async ask({sessionId, text, timeoutMs = this.timeoutMs, signal, requestId}) {
    const agent = await this._resolve(sessionId);
    if (agent.status !== 'idle') {
      throw new CompanionBridgeError('BUSY', 'the companion session is already running a turn; cancel it before sending');
    }
    const startSeq = agent.session.seq;
    const localAbort = new AbortController();
    const waitSignal = signal ? AbortSignal.any([signal, localAbort.signal]) : localAbort.signal;
    // Register before submitting: a fast turn may commit its end before prompt
    // admission resolves. Waiting on the committed boundary avoids both a race
    // on agent.whenIdle() and speaking text from an earlier turn.
    const ended = this._waitForTurnEnd(agent, {startSeq, timeoutMs, signal: waitSignal});
    let submitted;
    try {
      submitted = await this.sendText({sessionId, text, requestId, signal});
    } catch (error) {
      localAbort.abort();
      await ended.catch(() => {});
      throw error;
    }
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
    const texts = segment.filter((event) => event.type === 'assistant/message')
      .map(assistantText).filter(Boolean);
    return {
      text: texts.at(-1) ?? '',
      turn,
      endReason: end.data?.reason ?? null,
      throughSeq: end.seq,
      requestId: submitted.requestId,
    };
  }
}

export function turnCompleted(result) {
  return result?.endReason?.kind === 'completed';
}
