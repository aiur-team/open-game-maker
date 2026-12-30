import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { Dictation } from '@ogm/voice-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { composerDictationStart, watchTypedOver } from './composer-dictation';

describe('whether a message was spoken', () => {
  const listeners = new Map<string, (value: unknown) => void>();
  const spoken = { current: false };
  let input: HTMLTextAreaElement;
  let session: Awaited<ReturnType<ReturnType<typeof composerDictationStart>>>;
  const typing = () => input.dispatchEvent(new Event('beforeinput'));

  beforeEach(async () => {
    listeners.clear();
    spoken.current = false;
    input = document.createElement('textarea');
    watchTypedOver(input, spoken);
    const dictation = {
      on: (name: string, listener: (value: unknown) => void) => {
        listeners.set(name, listener);
        return () => listeners.delete(name);
      },
      pressStart: vi.fn(),
      pressEnd: vi.fn(),
      cancel: vi.fn(),
    } as unknown as Dictation;
    session = await composerDictationStart({
      dictation,
      element: document.createElement('div') as unknown as ComposerElement,
      input,
      activeDictation: { current: undefined },
      dictationFailed: { current: false },
      spoken,
      cancelDictation: { current: undefined },
      microphoneMuted: { current: false },
      setCaption: vi.fn(),
      setError: vi.fn(),
    })({ onPartial: vi.fn(), onLevel: vi.fn() });
  });

  const say = (text: string) => {
    listeners.get('transcript')!({ kind: 'final', text });
    input.value = text;
  };

  it('counts dictated words, also after a small correction', () => {
    expect(spoken.current).toBe(false);
    say('A tiny bakery');
    expect(spoken.current).toBe(true);
    input.setSelectionRange(2, 6);
    typing();
    expect(spoken.current).toBe(true);
  });

  it('leaves a draft typed when nothing was heard', () => {
    say(' ');
    expect(spoken.current).toBe(false);
  });

  it('forgets the words of a dictation that was called off', () => {
    listeners.get('transcript')!({ kind: 'partial', text: 'A tiny' });
    expect(spoken.current).toBe(true);
    session.cancel!();
    expect(spoken.current).toBe(false);
  });

  it('keeps a finished dictation spoken when the composer stops it once more', () => {
    say('A tiny bakery');
    session.cancel!();
    expect(spoken.current).toBe(true);
  });

  it.each([
    ['everything is typed over', () => input.select()],
    ['the box was emptied', () => (input.value = '')],
  ])('is a typed message again when %s', (_name, change) => {
    say('A tiny bakery');
    change();
    typing();
    expect(spoken.current).toBe(false);
  });
});
