import { expect, it, vi } from 'vitest';

import { GamepadPoller } from './gamepad.js';
import { pad } from './gamepad.fixture.js';

const virtualId = 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28DE Product: 11FF)';
function deckPad(index: number, id: string, buttons: number[] = [], axes?: number[]): Gamepad {
  return { ...pad(index, buttons, axes), id } as Gamepad;
}

it('distinguishes a held controller from a fresh press after release', () => {
  let current = deckPad(0, virtualId, [1]);
  const onActivity = vi.fn();
  const poller = new GamepadPoller({ getGamepads: () => [current], onActivity });
  poller.poll(10);
  poller.poll(20);
  current = deckPad(0, virtualId);
  poller.poll(30);
  current = deckPad(0, virtualId, [1]);
  poller.poll(40);

  expect(onActivity.mock.calls).toEqual([
    [10, true],
    [20, false],
    [40, true],
  ]);
});

it('recognizes a gradual stick movement after it crosses the dead zone', () => {
  let current = deckPad(0, virtualId, [1]);
  const onActivity = vi.fn();
  const poller = new GamepadPoller({ getGamepads: () => [current], onActivity });
  poller.poll(0);
  onActivity.mockClear();
  for (const [at, x] of [
    [10, 0.1],
    [20, 0.2],
    [30, 0.25],
    [40, 0.4],
  ] as const) {
    current = deckPad(0, virtualId, [], [x, 0, 0, 0]);
    poller.poll(at);
  }
  expect(onActivity.mock.calls).toEqual([
    [20, true],
    [30, false],
    [40, true],
  ]);
});

it('recognizes a new stick deflection after returning inside the dead zone', () => {
  let current = deckPad(0, virtualId, [1], [0.2, 0, 0, 0]);
  const onActivity = vi.fn();
  const poller = new GamepadPoller({ getGamepads: () => [current], onActivity });
  poller.poll(0);
  current = deckPad(0, virtualId, [], [0.1, 0, 0, 0]);
  poller.poll(10);
  onActivity.mockClear();
  current = deckPad(0, virtualId, [], [0.2, 0, 0, 0]);
  poller.poll(20);
  expect(onActivity).toHaveBeenLastCalledWith(20, true);
});

it('treats a new partial analog trigger as fresh activity but not a continuing hold', () => {
  const onActivity = vi.fn();
  let current = deckPad(0, virtualId, [1]);
  const poller = new GamepadPoller({ getGamepads: () => [current], onActivity });
  poller.setMapping({ brake: 'l2' }, { brake: 'axis' });
  poller.poll(0);
  const trigger = Array<number>(7).fill(0);
  trigger[6] = 0.4;
  current = deckPad(0, virtualId, trigger);
  poller.poll(10);
  poller.poll(20);
  expect(onActivity.mock.calls.slice(-2)).toEqual([
    [10, true],
    [20, false],
  ]);
});
