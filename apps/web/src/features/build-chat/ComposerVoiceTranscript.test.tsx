import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ComposerVoiceTranscript } from './ComposerVoiceTranscript';
import type { VoiceTurn } from './voice-transcript';

const turns = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `t${index}`, speaker: 'agent', text: `Line ${index}` }));

const view = (count: number) => (
  <ComposerVoiceTranscript
    turns={turns(count) as VoiceTurn[]}
    buttonRef={null}
    covered={false}
    onShowVoice={undefined}
  />
);

/* jsdom has no layout: each line is 100 high in a list 200 high. */
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.childElementCount * 100;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens at the newest line and stays there while lines arrive', () => {
  const { rerender } = render(view(4));
  expect(screen.getByRole('log').scrollTop).toBe(400);
  rerender(view(5));
  expect(screen.getByRole('log').scrollTop).toBe(500);
});

it('leaves a reader who scrolled up in place, and follows again from the end', () => {
  const { rerender } = render(view(4));
  const log = screen.getByRole('log');

  log.scrollTop = 50;
  fireEvent.scroll(log);
  rerender(view(5));
  expect(log.scrollTop).toBe(50);

  log.scrollTop = 300;
  fireEvent.scroll(log);
  rerender(view(6));
  expect(log.scrollTop).toBe(600);
});
