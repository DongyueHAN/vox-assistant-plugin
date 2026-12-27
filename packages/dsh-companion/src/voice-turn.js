import {CompanionBridgeError, turnCompleted} from './bridge.js';

function errorInfo(error) {
  if (error instanceof CompanionBridgeError) return {code: error.code, message: error.message};
  return {code: 'VOICE_TURN_FAILED', message: error instanceof Error ? error.message : String(error)};
}

/**
 * Orders finalized voice utterances for one native companion conversation.
 *
 * It owns no audio and no model call. The audio surface supplies final
 * transcripts and reacts to its events with playback and queue resets.
 * "interrupt" events carry the new generation immediately; callers must stop
 * queued audio for any older generation before starting the next answer.
 */
export class VoiceTurnController {
  constructor({bridge, sessionId = null, onEvent = () => {}, maxSeen = 256} = {}) {
    if (!bridge) throw new TypeError('a CompanionBridge is required');
    this.bridge = bridge;
    this.sessionId = sessionId ? String(sessionId) : null;
    this.onEvent = onEvent;
    this.maxSeen = Math.max(16, Number(maxSeen) || 256);
    this._generation = 0;
    this._seen = new Map();
    this._pending = null;
    this._current = null;
    this._loop = null;
    this._cancelling = null;
    this._closed = false;
    this._lastStarted = 0;
  }

  get busy() {
    return this._loop !== null;
  }

  get generation() {
    return this._generation;
  }

  _emit(event) {
    try {
      this.onEvent(event);
    } catch {
      // A screenshot/audio listener must not break turn ownership.
    }
  }

  _remember(utteranceId) {
    this._seen.set(utteranceId, true);
    while (this._seen.size > this.maxSeen) this._seen.delete(this._seen.keys().next().value);
  }

  async _ensureSession() {
    if (this.sessionId) return this.sessionId;
    const created = await this.bridge.createConversation();
    this.sessionId = String(created.sessionId);
    return this.sessionId;
  }

  _startLoop() {
    if (this._loop || this._closed) return;
    this._loop = this._run().finally(() => {
      this._loop = null;
      this._current = null;
      if (this._closed) return;
      if (this._pending) this._startLoop();
      else this._emit({type: 'idle', generation: this._generation});
    });
  }

  async _run() {
    while (this._pending) {
      const job = this._pending;
      this._pending = null;
      if (job.generation !== this._generation || this._closed) continue;

      let sessionId;
      try {
        sessionId = await this._ensureSession();
      } catch (error) {
        if (job.generation === this._generation && !this._closed) {
          this._emit({type: 'error', generation: job.generation, utteranceId: job.utteranceId, error: errorInfo(error)});
        }
        continue;
      }
      if (job.generation !== this._generation || this._closed) continue;
      while (this._cancelling) {
        const cancellation = this._cancelling;
        await cancellation.catch(() => {});
        if (this._cancelling === cancellation) this._cancelling = null;
      }
      if (job.generation !== this._generation || this._closed) continue;

      this._current = job;
      this._lastStarted = job.generation;
      this._emit({type: 'turn-start', generation: job.generation, utteranceId: job.utteranceId, sessionId});
      try {
        const result = await this.bridge.ask({sessionId, text: job.text, signal: undefined});
        if (job.generation !== this._generation || this._closed) continue;
        if (turnCompleted(result)) {
          this._emit({
            type: 'answer',
            generation: job.generation,
            utteranceId: job.utteranceId,
            sessionId,
            text: result.text,
            turn: result.turn,
            throughSeq: result.throughSeq,
          });
        } else {
          this._emit({
            type: 'error',
            generation: job.generation,
            utteranceId: job.utteranceId,
            error: {code: 'TURN_NOT_COMPLETED', message: `DSH ended the turn as ${result.endReason?.kind ?? 'unknown'}.`},
          });
        }
      } catch (error) {
        if (job.generation === this._generation && !this._closed) {
          this._emit({type: 'error', generation: job.generation, utteranceId: job.utteranceId, error: errorInfo(error)});
        }
      }
    }
  }

  /**
   * Accept a finalized transcript. Returns immediately; the answer, error,
   * or interruption is delivered through onEvent. While a turn is active,
   * interrupt=true (the default) cancels the native DSH turn and replaces
   * any not-yet-started utterance with this newer one.
   */
  submit({utteranceId, text, interrupt = true} = {}) {
    if (this._closed) return {accepted: false, reason: 'closed'};
    if (typeof utteranceId !== 'string' || !utteranceId.trim()) {
      return {accepted: false, reason: 'invalid_utterance_id'};
    }
    if (typeof text !== 'string' || !text.trim()) return {accepted: false, reason: 'empty_text'};
    const id = utteranceId.trim();
    if (this._seen.has(id)) return {accepted: false, reason: 'duplicate'};
    if (this.busy && !interrupt) return {accepted: false, reason: 'busy'};

    this._remember(id);
    const previousGeneration = this._generation;
    const generation = ++this._generation;
    const utterance = {utteranceId: id, text: text.trim(), generation};
    this._pending = utterance;
    if (previousGeneration > 0) {
      this._emit({
        type: 'interrupt', generation, previousGeneration,
        utteranceId: id,
        reason: this._lastStarted === previousGeneration ? 'barge-in' : 'replace',
      });
    }
    if (this.busy && this.sessionId) {
      // Invalidate first, then ask DSH to abort the native turn. Any late
      // answer is already stale by generation and can never be spoken.
      this._cancelling = this.bridge.cancel(this.sessionId).catch(() => ({}));
    }
    this._startLoop();
    return {accepted: true, generation};
  }

  /** Stop accepting transcripts and cancel the active native turn, if any. */
  async dispose() {
    if (this._closed) return;
    this._closed = true;
    this._generation++;
    this._pending = null;
    this._emit({type: 'interrupt', generation: this._generation, previousGeneration: Math.max(0, this._generation - 1), reason: 'dispose'});
    if (this.busy && this.sessionId) await this.bridge.cancel(this.sessionId).catch(() => ({}));
    await this._loop?.catch(() => {});
  }
}
