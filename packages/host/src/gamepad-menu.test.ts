import type { ActionFrame } from '@ogm/contracts/input';
import { expect, it } from 'vitest';

import { GamepadPoller, type ActionKinds } from './gamepad.js';
import { pad, padWithDpad } from './gamepad.fixture.js';

function poll(actions: ActionKinds) {
  const frames: ActionFrame[] = [];
  let current = pad(3, []);
  let at = 10;
  const poller = new GamepadPoller({ getGamepads: () => [current], now: () => at });
  poller.setMapping(undefined, actions);
  poller.onFrame((frame) => frames.push(frame));
  const press = (next: Gamepad) => {
    current = next;
    frames.length = 0;
    poller.poll((at += 10));
    return frames.map(({ actions, menuPad }) => ({ actions, menuPad }));
  };
  return { poller, press };
}
const NONE = { south: false, east: false, direction: null, confirm: 'south' };

it('tells menus about south, east, the D-pad and the stick when no action is on them, and changes no action', () => {
  const { press } = poll({ attack: 'button' });
  const idle = { attack: false };
  expect(press(pad(3, [1]))).toEqual([{ actions: { attack: true }, menuPad: { ...NONE, south: true } }]);
  expect(press(pad(3, []))).toEqual([{ actions: idle, menuPad: undefined }]);
  expect(press(pad(3, [0, 1]))).toEqual([{ actions: idle, menuPad: { ...NONE, east: true } }]);
  expect(press(pad(3, []))).toEqual([{ actions: idle, menuPad: undefined }]);
  expect(press(pad(3, [], [0.2, 0.9, 0, 0]))).toEqual([{ actions: idle, menuPad: { ...NONE, direction: 'down' } }]);
  // A stick that trembles sends nothing new.
  expect(press(pad(3, [], [0.3, 0.8, 0, 0]))).toEqual([]);
});

it('reads the D-pad for menus also where another action has it', () => {
  const { poller, press } = poll({});
  poller.setMapping({ item: 'up' }, { item: 'button' });
  expect(press(padWithDpad(1))).toEqual([{ actions: { item: true }, menuPad: { ...NONE, direction: 'up' } }]);
});

it('keeps a button that was held through a change of controls from menus until it is let go', () => {
  const { poller, press } = poll({ attack: 'button' });
  press(pad(3, [1]));
  poller.setMapping(undefined, { confirm: 'button' }, true);
  expect(press(pad(3, [1]))).toEqual([{ actions: { confirm: false }, menuPad: undefined }]);
  press(pad(3, []));
  expect(press(pad(3, [1]))).toMatchObject([{ menuPad: { south: true } }]);
});

it('releases a menu button when the pad goes away, and names the button that confirms on the device', () => {
  const { poller, press } = poll({});
  poller.setMenuConfirm('east');
  expect(press(pad(3, [0, 1]))).toMatchObject([{ menuPad: { east: true, confirm: 'east' } }]);
  expect(press({ ...pad(3, []), connected: false })).toEqual([{ actions: {}, menuPad: undefined }]);
});
