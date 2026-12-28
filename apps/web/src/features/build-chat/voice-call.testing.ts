import type { AiurComposer } from '@aiur/conversation';
import { act, fireEvent } from '@testing-library/react';

/** Stands in for the voice connection, and counts the calls that ended. */
export const voice = { ended: 0, listeners: new Map<string, (frame: unknown) => void>() };

const listen = (kind: string) => (name: string, listener: (frame: unknown) => void) => {
  voice.listeners.set(`${kind}:${name}`, listener);
  return () => voice.listeners.delete(`${kind}:${name}`);
};
/** For `vi.mock('@ogm/voice-client')`, over the original. */
export const voiceClient = {
  unlockSpeech() {},
  Dictation: class {
    static isSupported = () => true;
    on = listen('dictation');
    pressStart() {}
    pressEnd() {}
    cancel() {}
    setMuted() {}
  },
  VoiceClient: class {
    on = listen('call');
    async startFromGesture() {}
    end() {
      voice.ended += 1;
      voice.listeners.get('call:ended')?.({ reason: 'user_end' });
    }
    setMuted() {}
    recoverMicrophone() {}
    playbackProgress = () => undefined;
  },
};
/** What the API answers to `/voice/token`. */
export const voiceToken = { token: 't', url: 'wss://voice.example.test', expires_at: '2030-01-01T00:00:00.000Z' };

/** Takes a call on this composer. `settle` lets what a press started finish. */
export async function startCall(composer: AiurComposer, settle: () => Promise<unknown>) {
  voice.ended = 0;
  for (const part of ['mic', 'voice']) {
    fireEvent.click(composer.shadowRoot!.querySelector(`[part="${part}"]`)!);
    await settle();
  }
  act(() => voice.listeners.get('dictation:transcript')?.({ kind: 'final', text: '' }));
  await settle();
}
export const inCall = (composer: AiurComposer | null) => composer?.hasAttribute('data-live-call');
