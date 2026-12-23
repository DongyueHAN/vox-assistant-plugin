import {CompanionBridge, CompanionBridgeError, turnCompleted} from './src/bridge.js';
import {VoiceTurnController} from './src/voice-turn.js';

export const inject = ['sessionController', 'agents', 'agentPresets'];

export const DEFAULT_COMPANION_PRESET = 'vox-companion';

const bridges = new WeakMap();

/**
 * Host half of Xiaozhi. It deliberately registers no second model loop and no
 * model credentials; the preset provides the character and the public Session
 * controller provides the native DSH turn.
 *
 * Voice input/output and the floating pet surface are not reimplemented here.
 * They must be ported from the existing vox-assistant-plugin renderer and
 * ASR/TTS worker sources with only the model call site replaced by this bridge.
 */
export function apply(ctx, config = {}) {
  const presetId = typeof config.presetId === 'string' && config.presetId ? config.presetId : DEFAULT_COMPANION_PRESET;
  const bridge = new CompanionBridge(ctx, {
    presetId,
    timeoutMs: Number.isFinite(config.timeoutMs) ? config.timeoutMs : undefined,
  });
  bridges.set(ctx, bridge);
  ctx.effect(() => () => bridges.delete(ctx));

  let lastConversationId = null;
  const commands = ctx.get?.('commands');
  if (commands?.register) {
    ctx.effect(() => commands.register({
      name: 'vox-chat',
      description: '让小紫用独立的原生 DSH 会话回答一句话（不使用当前工作会话）',
      input: {hint: '<一句话>'},
      handler: async ({rawInput, signal}) => {
        const text = String(rawInput ?? '').trim();
        if (!text) return {kind: 'error', text: '用法：/vox-chat <一句话>'};
        try {
          if (!lastConversationId) {
            const created = await bridge.createConversation();
            lastConversationId = created.sessionId;
          }
          const result = await bridge.ask({sessionId: lastConversationId, text, signal});
          if (!turnCompleted(result)) {
            return {kind: 'error', text: `小紫这一轮没有完成（${result.endReason?.kind ?? 'unknown'}）。`};
          }
          return {kind: 'success', text: result.text || '小紫这一轮没有给出文字回答。'};
        } catch (error) {
          if (error?.code === 'SESSION_UNAVAILABLE') lastConversationId = null;
          if (signal?.aborted && lastConversationId) {
            await bridge.cancel(lastConversationId).catch(() => {});
            return {kind: 'error', text: '已取消小紫的这一轮回答。'};
          }
          return {kind: 'error', text: error?.message ?? String(error)};
        }
      },
    }));
  }
}

export {CompanionBridge, CompanionBridgeError, VoiceTurnController, turnCompleted};

export function bridgeFor(ctx) {
  return bridges.get(ctx);
}
