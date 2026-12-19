import type { ActionValue } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { KeyboardInput, type RawKey } from '../input/keyboard.js';
import { createHostInput } from './host-input.js';
import { GBA_CONTROL_BINDINGS } from './manifest.js';

// Kevin 2026-12-17: on a laptop Enter pressed the game's button and opened the OGM menu at once. Enter is the
// game's A (confirm); Esc alone opens the OGM menu and never reaches the game as a button.
const A = 8;
const START = 3;

function keyboardGame(hostMenu = true) {
  const canvas = document.createElement('canvas');
  const send = vi.fn();
  const requestPause = vi.fn();
  const host = createHostInput(send, requestPause, hostMenu);
  /* Raw keys go to the host, which opens the OGM menu on Escape (pointer-overlay, frame-input). */
  const rawKeys: RawKey[] = [];
  const keyboard = new KeyboardInput(
    canvas,
    hostMenu ? GBA_CONTROL_BINDINGS : { Escape: 'start', ...GBA_CONTROL_BINDINGS },
    (actions: Record<string, ActionValue>) => host.accept({ playerIndex: 0, tick: 1, source: 'keyboard', actions }),
    (key) => rawKeys.push(key),
    ['Escape'],
    !hostMenu,
  );
  const key = (type: 'keydown' | 'keyup', code: string) =>
    canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
  return { send, requestPause, rawKeys, keyboard, key };
}

it('sends Enter to the game as A and never opens the OGM menu', () => {
  const { send, requestPause, rawKeys, key } = keyboardGame();
  key('keydown', 'Enter');
  key('keyup', 'Enter');
  expect(send.mock.calls).toEqual([
    [0, A, 1],
    [0, A, 0],
  ]);
  expect(requestPause).not.toHaveBeenCalled();
  expect(rawKeys).toEqual([]);
});

it('hands Esc to the host for the OGM menu without pressing any game button', () => {
  const { send, requestPause, rawKeys, key } = keyboardGame();
  key('keydown', 'Escape');
  key('keyup', 'Escape');
  expect(rawKeys).toEqual([
    { code: 'Escape', down: true },
    { code: 'Escape', down: false },
  ]);
  expect(send).not.toHaveBeenCalled();
  expect(requestPause).not.toHaveBeenCalled();
});

it('presses START on Esc where the host has no OGM menu', () => {
  const { send, requestPause, rawKeys, key } = keyboardGame(false);
  key('keydown', 'Escape');
  key('keyup', 'Escape');
  expect(send.mock.calls).toEqual([
    [0, START, 1],
    [0, START, 0],
  ]);
  expect(rawKeys).toEqual([]);
  expect(requestPause).not.toHaveBeenCalled();
});

it('binds no key to START, which the OGM menu passes on when it closes', () => {
  expect(Object.values(GBA_CONTROL_BINDINGS)).not.toContain('start');
  expect(GBA_CONTROL_BINDINGS).not.toHaveProperty('Escape');
  const { send, requestPause, key } = keyboardGame();
  for (const code of Object.keys(GBA_CONTROL_BINDINGS)) {
    key('keydown', code);
    key('keyup', code);
  }
  expect(requestPause).not.toHaveBeenCalled();
  expect(send.mock.calls.filter(([, button]) => button === START)).toEqual([]);
});
