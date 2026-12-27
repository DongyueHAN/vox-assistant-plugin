import {CompanionBridge, CompanionBridgeError, turnCompleted} from './src/bridge.js';
import {VoiceTurnController} from './src/voice-turn.js';
import {turnCompletion} from './src/turn-completion.js';
import {installVoiceHost} from './src/voice-host.js';
import {installDesktopPetControl} from './src/desktop-pet-control.js';

export const inject = ['sessionController', 'agents', 'agentPresets', 'llm'];

export const DEFAULT_COMPANION_PRESET = 'vox-companion';

const bridges = new WeakMap();

/**
 * Host half of Xiaozhi. It deliberately registers no second model loop and no
 * model credentials; the preset provides the character and the public Session
 * controller provides the native DSH turn.
 *
 * The legacy Windows voice runtime is mounted when DSH provides a webServer.
 * Its model call site is this bridge; it never owns a second model loop.
 * Profiles without a web server still get the preset and /vox-chat command.
 */
export function apply(ctx, config = {}) {
  // Optional on minimalist hosts. The projection is metadata only and independent of Memory/voice.
  ctx.inject?.(['sessionProjections'], async sub => { await sub.sessionProjections.register(turnCompletion); });
  const presetId = typeof config.presetId === 'string' && config.presetId ? config.presetId : DEFAULT_COMPANION_PRESET;
  const bridge = new CompanionBridge(ctx, {
    presetId,
    timeoutMs: Number.isFinite(config.timeoutMs) ? config.timeoutMs : undefined,
  });
  bridges.set(ctx, bridge);
  ctx.effect(() => () => bridges.delete(ctx));

  if (config.voice?.enabled !== false && typeof ctx.inject === 'function') {
    ctx.inject(['webServer','llm','sessionQuery','storageDomain','workspaceRegistry'], (voiceCtx) => {
      voiceCtx.effect(() => {
        let host,pet;
        try {
          host = installVoiceHost(voiceCtx, {
            bridge,
            admitVoice:message=>pet?.admitVoice?.(message)??!message?.viewLease,
            turnMs: Number.isFinite(config.voice?.turnMs) ? config.voice.turnMs : undefined,
          });
        } catch (error) {
          // A second owner (for example the legacy host loaded from platforms/)
          // must not take the whole companion plugin down with a duplicate
          // upgrade route. Text entry remains usable; the failure is visible
          // in the host log.
          console.warn('[vox-companion] voice host not started:', error?.message ?? error);
          return () => {};
        }
        try{pet=installDesktopPetControl(voiceCtx,{voiceActive:host.activeVoice,detachVoice:host.detachViewLease})}catch{}
        return () => {pet?.dispose();host.dispose()};
      });
    });
  }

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
          const result = await bridge.ask({sessionId: lastConversationId, text, signal,cancelOnAbort:true});
          if (!turnCompleted(result)) {
            return {kind: 'error', text: `小紫这一轮没有完成（${result.endReason?.kind ?? 'unknown'}）。`};
          }
          return {kind: 'success', text: result.text || '小紫这一轮没有给出文字回答。'};
        } catch (error) {
          if (error?.code === 'SESSION_UNAVAILABLE') lastConversationId = null;
          if (signal?.aborted && lastConversationId) {
            // Only the request-owned AbortSignal can cancel.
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
