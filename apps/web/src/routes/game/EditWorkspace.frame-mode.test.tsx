import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { GameFrameController } from '../../features/editor/frame';
import { useEditorFrameMode } from './EditWorkspace';

function start(mode: 'play' | 'edit', playing: boolean, arenaActive = false) {
  const focusGame = vi.fn();
  const frame = { setMode: vi.fn(), focusGame } as unknown as GameFrameController;
  const hook = renderHook((props) => useEditorFrameMode(frame, props.mode, props.playing, props.arenaActive), {
    initialProps: { mode, playing, arenaActive },
  });
  return { focusGame, ...hook };
}

it('gives a game that starts to play from the editor the keys and the controller, once each time', () => {
  const { focusGame, rerender } = start('edit', false);
  expect(focusGame).not.toHaveBeenCalled();
  rerender({ mode: 'edit', playing: true, arenaActive: false });
  rerender({ mode: 'edit', playing: true, arenaActive: false });
  expect(focusGame).toHaveBeenCalledOnce();
  rerender({ mode: 'edit', playing: false, arenaActive: false });
  expect(focusGame).toHaveBeenCalledOnce();
  rerender({ mode: 'edit', playing: true, arenaActive: false });
  expect(focusGame).toHaveBeenCalledTimes(2);
});

it('leaves the arena and the play page to hand them over themselves', () => {
  expect(start('edit', true, true).focusGame).not.toHaveBeenCalled();
  expect(start('play', true).focusGame).not.toHaveBeenCalled();
});

it('leaves the keys with somebody who types a message', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const message = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('textarea'));
  message.focus();
  const { focusGame, rerender } = start('edit', false);
  rerender({ mode: 'edit', playing: true, arenaActive: false });
  expect(focusGame).not.toHaveBeenCalled();
  host.remove();
});
