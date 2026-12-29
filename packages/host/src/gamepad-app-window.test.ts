import type { ActionFrame } from '@ogm/contracts/input';
import { describe, expect, it, vi } from 'vitest';

import { pad } from './gamepad.fixture.js';
import { GamepadPoller } from './gamepad.js';

const [SOUTH, EAST, SELECT, START] = [0, 1, 8, 9];
const actions = { confirm: 'button', back: 'button', move: 'stick' } as const;
const still = { x: 0, y: 0 };

/** A game that keeps running while an app window opens and closes over it. */
function runningGame() {
  let at = 0;
  let held: number[] = [];
  let axes = [0, 0, 0, 0];
  const app = { hasPad: false };
  const onSystemButton = vi.fn();
  const frames: ActionFrame[] = [];
  const poller = new GamepadPoller({
    getGamepads: () => [
      pad(
        0,
        Array.from({ length: 17 }, (_, index) => Number(held.includes(index))),
        axes,
      ),
    ],
    appHasPad: () => app.hasPad,
    now: () => at,
    onSystemButton,
  });
  poller.setMapping({ confirm: 'south', back: 'east', move: 'leftStick' }, actions);
  poller.onFrame((frame) => frames.push(frame));
  return {
    app,
    frames,
    onSystemButton,
    poller,
    /** What the game was sent in one sample, later than the 250 ms after which an unchanged state is sent again. */
    hold(buttons: number[], stick = 0) {
      held = buttons;
      axes = [stick, 0, 0, 0];
      frames.length = 0;
      poller.poll((at += 300));
      return frames.map((frame) => frame.actions);
    },
  };
}

describe('a controller while an app window is open over the game', () => {
  it.each([
    ['A', SOUTH, 'confirm'],
    ['B', EAST, 'back'],
  ] as const)(
    'keeps the %s that closes the window from the game until it is pressed again',
    (_name, button, action) => {
      const { app, hold } = runningGame();
      hold([]);
      app.hasPad = true;
      hold([]);
      expect(hold([button])).toEqual([]);
      app.hasPad = false;
      expect(hold([button])).toEqual([{ confirm: false, back: false, move: still }]);
      expect(hold([button])).toEqual([{ confirm: false, back: false, move: still }]);
      hold([]);
      expect(hold([button])).toEqual([{ confirm: false, back: false, move: still, [action]: true }]);
    },
  );

  it('keeps a press from the game that the app reads first, so that its window is already gone', () => {
    const { app, hold } = runningGame();
    app.hasPad = true;
    hold([]);
    app.hasPad = false;
    expect(hold([EAST])).toEqual([{ confirm: false, back: false, move: still }]);
  });

  it('keeps a press that Restart began in the app from the new game, but not the first press after that', () => {
    const restarted = runningGame();
    expect(restarted.hold([SOUTH])).toEqual([{ confirm: false, back: false, move: still }]);
    restarted.hold([]);
    expect(restarted.hold([SOUTH])).toEqual([{ confirm: true, back: false, move: still }]);

    // A browser shows a controller only from its first press on.
    let pads: Gamepad[] = [];
    const heard = vi.fn();
    const poller = new GamepadPoller({ getGamepads: () => pads, appHasPad: () => false });
    poller.setMapping({ confirm: 'south' }, { confirm: 'button' });
    poller.onFrame(({ actions }) => heard(actions.confirm));
    poller.poll(0);
    pads = [pad(0, [1])];
    poller.poll(10);
    expect(heard).toHaveBeenLastCalledWith(true);
  });

  it('lets go of what the game held when the window opens, and hears it again only after a release', () => {
    const { app, frames, hold } = runningGame();
    hold([]);
    expect(hold([SOUTH], 0.8)).toEqual([{ confirm: true, back: false, move: { x: 0.8, y: 0 } }]);
    app.hasPad = true;
    expect(hold([SOUTH], 0.8)).toEqual([{ confirm: false, back: false, move: still }]);
    expect(frames[0]).toMatchObject({ cancelPending: true });
    expect(hold([SOUTH], 0.8)).toEqual([]);
    app.hasPad = false;
    expect(hold([SOUTH], 0.8)).toEqual([{ confirm: false, back: false, move: still }]);
    hold([]);
    expect(hold([SOUTH], 0.8)).toEqual([{ confirm: true, back: false, move: { x: 0.8, y: 0 } }]);
  });

  it('still reports Start and Select once each, and not the ones that closed the window', () => {
    const { app, hold, onSystemButton } = runningGame();
    app.hasPad = true;
    hold([]);
    hold([START]);
    hold([START]);
    expect(onSystemButton.mock.calls.map(([button]) => button)).toEqual(['pause']);
    app.hasPad = false;
    hold([START]);
    hold([]);
    expect(onSystemButton).toHaveBeenCalledOnce();

    app.hasPad = true;
    hold([]);
    app.hasPad = false;
    hold([SELECT]);
    expect(onSystemButton).toHaveBeenCalledOnce();
    hold([]);
    hold([SELECT]);
    expect(onSystemButton.mock.calls.map(([button]) => button)).toEqual(['pause', 'back']);
  });

  it('leaves a text entry its own capture, and does not give the controller back while the window stays', () => {
    const { app, hold, poller } = runningGame();
    app.hasPad = true;
    hold([]);
    const snapshots = vi.fn();
    const release = poller.captureSnapshots(snapshots);
    hold([SOUTH]);
    expect(snapshots).toHaveBeenLastCalledWith(expect.objectContaining({ deviceIndex: 0 }), true);
    release();
    hold([]);
    expect(hold([SOUTH])).toEqual([]);
  });
});
