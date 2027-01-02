import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VoiceLive } from './VoiceLive';
import type { ReplyPlayback } from './spoken-captions';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const text = 'Sure, every torch now flickers.';
const reply = { id: 'builder-turn-1', speaker: 'assistant' as const, text, interim: false };

function view(turns: (typeof reply)[], playback: ReplyPlayback) {
  const controls = { onMute: vi.fn(), onEnd: vi.fn(), onChat: vi.fn() };
  return <VoiceLive {...controls} muted={false} status="speaking" turns={turns} playback={playback} />;
}

const unheard = () =>
  [...screen.getByRole('log').querySelectorAll('.ogm-voice-interim')].map((word) => word.textContent).join('');
const tick = (ms = 100) => act(() => void vi.advanceTimersByTime(ms));

it('lights a complete reply word by word as its audio plays', () => {
  let audio: ReturnType<ReplyPlayback> = { played: 0, received: 4 };
  const playback = vi.fn<ReplyPlayback>(() => audio);
  const { rerender } = render(view([], playback));
  rerender(view([reply], playback));
  expect(unheard()).toBe(text);
  const words = [...screen.getByRole('log').querySelectorAll('[data-speaker] span span')];

  audio = { played: 2, received: 4 };
  tick();
  expect(unheard()).toBe('now flickers.');
  // Speech only restyles the words, so screen readers don't hear the caption again.
  expect([...screen.getByRole('log').querySelectorAll('[data-speaker] span span')]).toEqual(words);

  audio = undefined;
  tick();
  expect(unheard()).toBe('');
  expect(screen.getByRole('log').querySelector('.ogm-voice-caret')).toBeNull();
  expect([...screen.getByRole('log').querySelectorAll('[data-speaker] span span')]).toEqual(words);

  audio = { played: 0, received: 4 };
  tick();
  expect(unheard()).toBe('');
});

it('does not light a whole caption from the first fraction of its audio', () => {
  const playback: ReplyPlayback = () => ({ played: 0.2, received: 0.2 });
  render(view([reply], playback));
  expect(unheard()).toBe('every torch now flickers.');
});

it('waits briefly for audio, then shows a reply that has none', () => {
  const playback: ReplyPlayback = () => undefined;
  const { rerender } = render(view([], playback));
  rerender(view([reply], playback));
  expect(unheard()).toBe(text);
  tick(1600);
  expect(unheard()).toBe('');
});

it('does not dim a lit caption again when its audio is very late', () => {
  let audio: ReturnType<ReplyPlayback> = undefined;
  const playback: ReplyPlayback = () => audio;
  const { rerender } = render(view([], playback));
  rerender(view([reply], playback));
  tick(1600);
  audio = { played: 0, received: 4 };
  tick();
  expect(unheard()).toBe('');
});

it('paces only the newest reply', () => {
  const playback: ReplyPlayback = () => ({ played: 0, received: 4 });
  const next = { ...reply, id: 'builder-turn-2', text: 'Done.' };
  render(view([reply, next], playback));
  expect(unheard()).toBe('Done.');
});

it('shows earlier replies in full when the view reopens', () => {
  render(view([reply], () => undefined));
  expect(unheard()).toBe('');
});

it('leaves a reply that follows closely on another dim until its own audio plays', () => {
  let audio: ReturnType<ReplyPlayback> = { played: 6, received: 6 };
  const playback: ReplyPlayback = () => audio;
  const { rerender } = render(view([], playback));
  rerender(view([reply], playback));
  expect(unheard()).toBe(text);

  audio = { played: 8, received: 10 };
  tick();
  expect(unheard()).toBe('now flickers.');
});

it('lights the last words shortly after faster speech finishes, and dims them again for late audio', () => {
  let audio: ReturnType<ReplyPlayback> = { played: 1, received: 1 };
  const playback: ReplyPlayback = () => audio;
  render(view([reply], playback));
  expect(unheard()).not.toBe('');
  tick(600);
  expect(unheard()).toBe('');

  audio = { played: 1, received: 4 };
  tick();
  expect(unheard()).not.toBe('');
});

it('follows a reply read aloud by the browser, counted in characters', () => {
  // speechProgress: the game's own chat reads replies aloud instead of playing their audio.
  let speech: ReturnType<ReplyPlayback> = { played: 0, received: text.length };
  const { rerender } = render(view([], () => speech));
  rerender(view([reply], () => speech));
  speech = { played: text.indexOf('now'), received: text.length };
  tick();
  expect(unheard()).toBe('now flickers.');
  expect(screen.getByRole('log').querySelector('.ogm-voice-caret')).not.toBeNull();
});
