import { defineComposer } from '@aiur/conversation';
import type { AiurComposer } from '@aiur/conversation';
import { afterEach, expect, it, vi } from 'vitest';

import { bindComposerVoiceControls } from './composer-voice-controls';

defineComposer();
afterEach(() => document.body.replaceChildren());

/** The real composer with dictation, and its buttons as a finger, a mouse or a key works them. */
function composer() {
  const element = document.createElement('aiur-composer') as AiurComposer;
  document.body.append(element);
  element.adapters = {
    dictation: { start: vi.fn(async () => ({ stop: async () => '', cancel: () => undefined })) },
  } as unknown as AiurComposer['adapters'];
  bindComposerVoiceControls(element, {
    canDictate: true,
    microphoneMuted: { current: false },
    setMuted: () => undefined,
    voiceBusy: () => false,
    prepareVoice: () => undefined,
    endCall: () => undefined,
  });
  const send = (name: string, type: string, detail: number) =>
    element
      .shadowRoot!.querySelector(`[part="${name}"]`)!
      .dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, button: 0, detail }));
  return {
    recording: () => element.hasAttribute('data-recording'),
    press: (name: string) => send(name, 'pointerdown', 0),
    click: (name: string, detail = 1) => send(name, 'click', detail),
  };
}

it('keeps recording when the tap that started it also clicks Close, which took its place', async () => {
  const { recording, press, click } = composer();
  press('mic');
  await vi.waitFor(() => expect(recording()).toBe(true));
  click('cancel');
  expect(recording()).toBe(true);
  /* The next tap on Close is a real one. */
  press('cancel');
  click('cancel');
  await vi.waitFor(() => expect(recording()).toBe(false));
});

it('closes for a key right after the tap that started it', async () => {
  const { recording, press, click } = composer();
  press('mic');
  await vi.waitFor(() => expect(recording()).toBe(true));
  click('cancel', 0);
  await vi.waitFor(() => expect(recording()).toBe(false));
});
