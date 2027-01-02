import { afterEach, expect, it, vi } from 'vitest';

const speaking = vi.hoisted(() => ({ onProgress: undefined as ((read: number) => void) | undefined }));
vi.mock('@ogm/voice-client', () => ({
  speak: (_text: string, options: { onProgress?: (read: number) => void }) => {
    speaking.onProgress = options.onProgress;
    return { cancel: vi.fn() };
  },
}));

import { cancelSpeech, enqueueSpeech, speechProgress } from './speech-queue';

const owner = Symbol('reply');
afterEach(() => cancelSpeech(owner));

it('tells how much of a reply being read aloud has been heard', () => {
  const reply = 'Sure. I will add a flicker';
  expect(speechProgress(reply)).toBeUndefined();
  enqueueSpeech(owner, `${reply} Saved to settings.`);
  expect(speechProgress(reply)).toEqual({ played: 0, received: 26 });
  speaking.onProgress?.(13);
  expect(speechProgress(reply)).toEqual({ played: 13, received: 26 });
  // The line read after the reply doesn't hold the reply's caption back.
  speaking.onProgress?.(30);
  expect(speechProgress(reply)).toEqual({ played: 26, received: 26 });
  cancelSpeech(owner);
  expect(speechProgress(reply)).toBeUndefined();
});

it('keeps a queued reply unread while an earlier one is still being read', () => {
  enqueueSpeech(owner, 'First reply.');
  enqueueSpeech(owner, 'Second reply.');
  speaking.onProgress?.(6);
  expect(speechProgress('Second reply.')).toEqual({ played: 0, received: 13 });
  expect(speechProgress('Third reply.')).toBeUndefined();
});
