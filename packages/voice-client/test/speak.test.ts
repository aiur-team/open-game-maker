import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { speak, unlockSpeech } from '../src/speak.js';

class FakeUtterance {
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onboundary: ((event: { charIndex: number }) => void) | null = null;
  lang = '';
  rate = 1;
  volume = 1;

  constructor(readonly text: string) {}
}

describe('speak', () => {
  const utterances: FakeUtterance[] = [];
  const synthesis = {
    speak: vi.fn((utterance: FakeUtterance) => utterances.push(utterance)),
    cancel: vi.fn(),
  };

  beforeEach(() => {
    utterances.length = 0;
    synthesis.speak.mockClear();
    synthesis.cancel.mockClear();
    vi.useFakeTimers();
    Object.assign(globalThis, {
      SpeechSynthesisUtterance: FakeUtterance,
      speechSynthesis: synthesis,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
    Reflect.deleteProperty(globalThis, 'speechSynthesis');
  });

  function finish(index: number) {
    utterances[index]?.onend?.();
    vi.runAllTimers();
  }

  it('says how far into the text it has read, by sentence and by word', () => {
    const onProgress = vi.fn();
    speak('Sure. I will add a flicker and send a clip', { onProgress });

    expect(onProgress).toHaveBeenLastCalledWith(0);
    finish(0);
    expect(onProgress).toHaveBeenLastCalledWith(6);
    utterances[1]?.onboundary?.({ charIndex: 24 });
    expect(onProgress).toHaveBeenLastCalledWith(30);
  });

  it('speaks and highlights sentences sequentially', () => {
    const onSentence = vi.fn();
    const onEnd = vi.fn();
    speak('One. Two! Three?', { lang: 'en-GB', rate: 1.2, onSentence, onEnd });

    expect(onSentence).toHaveBeenNthCalledWith(1, 0, 'One.');
    expect(utterances[0]).toMatchObject({ text: 'One.', lang: 'en-GB', rate: 1.2 });
    finish(0);
    finish(1);
    finish(2);

    expect(onSentence.mock.calls).toEqual([
      [0, 'One.'],
      [1, 'Two!'],
      [2, 'Three?'],
    ]);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  // WebKit on Linux then starts the sentence and never ends it: the reply stops there, and the microphone stays held.
  it('never starts a sentence inside the end event of the one before', () => {
    speak('One. Two.');
    utterances[0]?.onend?.();
    expect(utterances).toHaveLength(1);
    vi.runAllTimers();
    expect(utterances[1]?.text).toBe('Two.');
  });

  it('unlocks iOS speech from a gesture without playing audible words', () => {
    unlockSpeech();
    expect(utterances).toEqual([expect.objectContaining({ volume: 0 })]);
  });

  it('reports a synthesis error and continues with the remaining sentences', () => {
    const onError = vi.fn();
    const onEnd = vi.fn();
    speak('One. Two.', { onError, onEnd });

    utterances[0]?.onerror?.({ error: 'not-allowed' });
    vi.runAllTimers();
    expect(onError).toHaveBeenCalledExactlyOnceWith('not-allowed');
    expect(utterances[1]?.text).toBe('Two.');
    finish(1);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('reports unavailable synthesis and completes the queue entry', async () => {
    Reflect.deleteProperty(globalThis, 'speechSynthesis');
    const onError = vi.fn();
    const onEnd = vi.fn();
    speak('One.', { onError, onEnd });

    await Promise.resolve();
    expect(onError).toHaveBeenCalledExactlyOnceWith('unsupported');
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('cancels the active sentence and does not start another', () => {
    const onSentence = vi.fn();
    const onError = vi.fn();
    const handle = speak('One. Two.', { onSentence, onError });

    handle.cancel();
    utterances[0]?.onerror?.({ error: 'canceled' });
    vi.runAllTimers();

    expect(synthesis.cancel).toHaveBeenCalledOnce();
    expect(onSentence).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
});
