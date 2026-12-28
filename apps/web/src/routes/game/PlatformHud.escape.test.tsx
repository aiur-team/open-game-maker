import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PlatformHud } from './PlatformHud';
import { frameHarness, saveContext } from './PlatformHud.test-fixture';

/* Escape opens and closes the pause menu (#3774). Who opens it is tested in features/editor/pause-keys.test.ts. */
const focusGame = vi.fn();
const frame = { ...frameHarness().frame, focusGame };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const panel = (open: boolean, onResume = vi.fn()) => (
  <PlatformHud
    build="published"
    frame={frame}
    gameId="game"
    open={open}
    paused={open}
    saveContext={saveContext}
    saves={false}
    onLeave={vi.fn()}
    onResume={onResume}
  />
);

it('gives the game the keyboard when the menu closes, and not when the screen goes away', () => {
  const { rerender, unmount } = render(panel(false));
  rerender(panel(true));
  expect(focusGame).not.toHaveBeenCalled();
  rerender(panel(false));
  expect(focusGame).toHaveBeenCalledOnce();
  rerender(panel(true));
  unmount();
  expect(focusGame).toHaveBeenCalledOnce();
});

it('gives it to the host’s own pointer once the game goes on, if nothing else took it', async () => {
  const iframe = document.body.appendChild(document.createElement('iframe'));
  const { rerender } = render(panel(true));
  const calls: string[] = [];
  vi.mocked(frame.resume).mockImplementation(() => calls.push('resume'));
  focusGame.mockImplementation(() => {
    calls.push('focus');
    iframe.focus();
  });
  rerender(panel(false));
  await act(async () => {});
  expect(calls).toEqual(['focus', 'resume', 'focus']);
  rerender(panel(true));
  focusGame.mockImplementation(() => calls.push('focus'));
  calls.length = 0;
  rerender(panel(false));
  await act(async () => {});
  expect(calls).toEqual(['focus', 'resume']);
  iframe.remove();
});

it('does not close the menu with the repeats of the held key that opened it', () => {
  const onResume = vi.fn();
  render(panel(true, onResume));
  const menu = screen.getByRole('dialog', { name: 'Paused' });
  fireEvent.keyDown(menu, { key: 'Escape', repeat: true });
  expect(onResume).not.toHaveBeenCalled();
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(onResume).toHaveBeenCalledOnce();
});
