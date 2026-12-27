import {installVoiceHost} from './voice-host.js';
import {installDesktopPetControl} from './desktop-pet-control.js';

// The pet borrows the voice route and must release its lease before it closes.
// Neither optional service should prevent the text command from registering.
export function mountVoiceRuntime(ctx, {bridge, turnMs}, {
  startHost = installVoiceHost,
  startPet = installDesktopPetControl,
  warn = console.warn,
} = {}) {
  let host, pet;
  try {
    host = startHost(ctx, {
      bridge,
      turnMs,
      admitVoice: message => pet?.admitVoice?.(message) ?? !message?.viewLease,
    });
  } catch (error) {
    warn('[vox-companion] voice host not started:', error?.message ?? error);
    return () => {};
  }
  try {
    pet = startPet(ctx, {voiceActive: host.activeVoice, detachVoice: host.detachViewLease});
  } catch {
    warn('[vox-companion] desktop pet control unavailable; voice remains active');
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    try {
      pet?.dispose();
    } finally {
      host.dispose();
    }
  };
}
