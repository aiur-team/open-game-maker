import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import { startGameConversationVoice } from './game-conversation-voice';

afterEach(() => vi.useRealTimers());

it('sends a spoken sentence with when its first words and its final text were heard (#4473)', () => {
  vi.useFakeTimers();
  const send = vi.fn(() => Promise.resolve());
  const callbacks = { onReply() {}, onSpeaking() {}, onEnd() {}, onError: vi.fn(), onAccessLost() {} };
  const voice = startGameConversationVoice('call', { send, observe: () => () => {} }, callbacks, new QueryClient());
  vi.setSystemTime(10_000);
  voice.transcript({ type: 'transcript', kind: 'partial', text: 'Make this', turn_id: 't1' } as never);
  vi.setSystemTime(12_500);
  voice.transcript({ type: 'transcript', kind: 'final', text: 'Make this one blue', turn_id: 't1' } as never);
  expect(send).toHaveBeenCalledWith('Make this one blue', 'call-0', { from: 10_000, to: 12_500 });
  expect(callbacks.onError).not.toHaveBeenCalled();
  voice.close();
});
