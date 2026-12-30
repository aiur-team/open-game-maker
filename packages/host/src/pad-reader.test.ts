import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pad } from './gamepad.fixture.js';
import { GamepadPoller } from './index.js';
import { padReader } from './pad-reader.js';

// A page that draws slowly, with controllers whose buttons follow the clock like real ones (#4866).
type Press = { from: number; to: number; button: number; pad?: number };
let presses: Press[];
let connected: number[];
let frameMs: number;
let cleanups: (() => void)[];

const held = (index: number) => {
  const buttons = Array<number>(17).fill(0);
  for (const press of presses)
    if ((press.pad ?? 0) === index && Date.now() >= press.from && Date.now() < press.to) buttons[press.button] = 1;
  return buttons;
};

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  presses = [];
  connected = [0];
  frameMs = 150;
  cleanups = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (callback) => setTimeout(() => callback(performance.now()), frameMs) as unknown as number,
  );
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => clearTimeout(handle));
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: vi.fn(() => connected.map((index) => pad(index, held(index)))),
  });
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  Reflect.deleteProperty(navigator, 'getGamepads');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** What one listener sees of one button: each time it goes down or up. */
function edges(button: number, index = 0): string[] {
  const seen: string[] = [];
  let down = false;
  cleanups.push(
    padReader(window).subscribe((pads) => {
      const now = pads.find((one) => one?.index === index)?.buttons[button]?.pressed ?? false;
      if (now !== down) seen.push(now ? 'down' : 'up');
      down = now;
    }),
  );
  return seen;
}

/** A game that hears A as `go`, and what it was sent. */
function game(appHasPad?: () => boolean) {
  const poller = new GamepadPoller(appHasPad ? { appHasPad } : {});
  poller.setMapping({ go: 'south' }, { go: 'button' });
  const sent: ActionFrame[] = [];
  poller.onFrame((frame) => sent.push(frame));
  poller.start();
  cleanups.push(() => poller.stop());
  const changes = (player = 0) =>
    sent
      .filter((frame) => frame.playerIndex === player)
      .map((frame) => frame.actions.go)
      .filter((go, at, all) => go !== all[at - 1]);
  return { poller, changes };
}

describe.each([100, 150, 200])('a page that draws once every %i ms', (ms) => {
  beforeEach(() => {
    frameMs = ms;
  });

  it.each([60, 100, 250])('hears each of 20 presses of %i ms once', (length) => {
    for (let n = 0; n < 20; n++) presses.push({ button: 0, from: 1000 + n * 370, to: 1000 + n * 370 + length });
    const menu = edges(0);
    const { changes } = game();
    vi.advanceTimersByTime(10_000);
    const once = Array.from({ length: 20 }, () => ['down', 'up']).flat();
    expect(menu).toEqual(once);
    expect(changes().slice(changes()[0] === false ? 1 : 0)).toEqual(once.map((edge) => edge === 'down'));
  });
});

it('hands out a held button once per drawn frame, so that holding repeats as before', () => {
  presses.push({ button: 13, from: 1000, to: 3000 });
  const listener = vi.fn();
  cleanups.push(padReader(window).subscribe(listener));
  vi.advanceTimersByTime(1100);
  listener.mockClear();
  vi.advanceTimersByTime(1500);
  expect(listener).toHaveBeenCalledTimes(10);
});

it('keeps two controllers apart', () => {
  connected = [0, 1];
  presses.push({ button: 0, from: 1000, to: 1060 }, { button: 0, pad: 1, from: 1030, to: 1090 });
  const { changes } = game();
  vi.advanceTimersByTime(2000);
  expect(changes(0)).toEqual([true, false]);
  expect(changes(1)).toEqual([true, false]);
});

it('lets go when a controller is unplugged in the middle of a press', () => {
  presses.push({ button: 0, from: 1000, to: 5000 });
  const { changes } = game();
  vi.advanceTimersByTime(1040);
  expect(changes()).toEqual([true]);
  connected = [];
  vi.advanceTimersByTime(20);
  expect(changes()).toEqual([true, false]);
});

it('hears a press that connects the controller', () => {
  connected = [];
  const seen = edges(0);
  vi.advanceTimersByTime(1000);
  presses.push({ button: 0, from: 1000, to: 1060 });
  connected = [0];
  window.dispatchEvent(new Event('gamepadconnected'));
  vi.advanceTimersByTime(300);
  expect(seen).toEqual(['down', 'up']);
});

it('leaks no press into the game when a menu opens or closes while a button is down', () => {
  let menu = false;
  const { changes } = game(() => menu);
  presses.push({ button: 0, from: 1000, to: 1060 });
  vi.advanceTimersByTime(1100);
  expect(changes()).toEqual([true, false]);
  menu = true;
  // One press inside the menu, and one that is still held when the menu closes.
  presses.push({ button: 0, from: 1200, to: 1260 }, { button: 0, from: 1500, to: 1900 });
  vi.advanceTimersByTime(500);
  menu = false;
  vi.advanceTimersByTime(1000);
  expect(changes()).toEqual([true, false]);
  presses.push({ button: 0, from: 2700, to: 2760 });
  vi.advanceTimersByTime(500);
  expect(changes()).toEqual([true, false, true, false]);
});

it('reads between frames only while a controller is there and the page is seen', () => {
  const read = navigator.getGamepads as ReturnType<typeof vi.fn>;
  const reads = () => {
    read.mockClear();
    vi.advanceTimersByTime(1500);
    return read.mock.calls.length;
  };
  connected = [];
  edges(0);
  expect(reads()).toBe(10);
  connected = [0];
  vi.advanceTimersByTime(150);
  expect(reads()).toBeGreaterThan(80);

  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  frameMs = 1e9; // a hidden page draws nothing
  vi.advanceTimersByTime(150);
  expect(reads()).toBe(0);
  visibility.mockRestore();
});
