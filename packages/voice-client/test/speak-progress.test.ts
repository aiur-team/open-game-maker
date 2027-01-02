import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { speak } from '../src/speak.js';

class FakeUtterance {
  onend: (() => void) | null = null;
  onboundary: ((event: { charIndex: number }) => void) | null = null;
  constructor(readonly text: string) {}
}
const utterances: FakeUtterance[] = [];

beforeEach(() => {
  utterances.length = 0;
  vi.useFakeTimers();
  Object.assign(globalThis, {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: { speak: (utterance: FakeUtterance) => utterances.push(utterance), cancel: vi.fn() },
  });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
  Reflect.deleteProperty(globalThis, 'speechSynthesis');
});

it('says how far into the text it has read, by sentence and by word', () => {
  const onProgress = vi.fn();
  speak('Sure. I will add a flicker and send a clip', { onProgress });

  expect(onProgress).toHaveBeenLastCalledWith(0);
  utterances[0]?.onend?.();
  vi.runAllTimers();
  expect(onProgress).toHaveBeenLastCalledWith(6);
  utterances[1]?.onboundary?.({ charIndex: 21 });
  expect(onProgress).toHaveBeenLastCalledWith(27);
});
