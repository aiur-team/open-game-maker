import type { ActionFrame } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { STEP_MS } from './clock.js';
import { harness, hostManifest, perSeatManifest, startMatch } from '../net/test/one-runtime.js';

describe('the runtime seam', () => {
  it('keeps a host-mode peer rendering: its step listener never runs the game step', () => {
    const { runtime, controller, dispatched, steps } = harness(hostManifest);
    expect(controller.mode).toBe('host');
    expect(controller.stepLocally).toBe(true);

    controller.handleMessage('net.role', { role: 'peer' });
    expect(controller.stepLocally).toBe(false);
    runtime.advance(100);

    expect(steps).toEqual([]);
    expect(dispatched).toEqual([]);
    expect(runtime.clock.tick).toBeGreaterThan(0);
  });

  it('sends neutral input during peer text entry and preserves new input after dismissal', () => {
    const { runtime, controller, sent } = harness(hostManifest);
    runtime.setLocalPlayerIndex(1);
    controller.handleMessage('net.role', { role: 'peer' });
    const step = (move: number) => {
      runtime.acceptHostFrame({ playerIndex: 1, tick: runtime.clock.tick + 1, source: 'gamepad', actions: { move } });
      runtime.advance(STEP_MS);
    };
    step(1);

    runtime.setLocalInputHeld(true, true);
    runtime.advance(STEP_MS);

    runtime.setLocalInputHeld(false);
    step(1);
    runtime.setLocalInputHeld(true, true);
    runtime.setLocalInputHeld(false);
    step(-1);

    expect(sent.filter(({ type }) => type === 'net.input')).toEqual([
      { type: 'net.input', payload: { f: { seq: 1, tick: 1, axes: [1], buttons: 0 } } },
      { type: 'net.input', payload: { f: { seq: 2, tick: 2, axes: [0], buttons: 0 } } },
      { type: 'net.input', payload: { f: { seq: 3, tick: 3, axes: [1], buttons: 0 } } },
      { type: 'net.input', payload: { f: { seq: 4, tick: 4, axes: [-1], buttons: 0 } } },
    ]);
  });

  it('discards queued local input from other seats when text entry opens', () => {
    const { runtime, dispatched } = harness(hostManifest);
    const local: ActionFrame = { playerIndex: 1, tick: 0, source: 'gamepad', actions: { move: 1 } };
    const remote: ActionFrame = { ...local, source: 'network', actions: { move: -1 } };
    runtime.acceptHostFrame(local);
    runtime.acceptHostFrame(remote);

    runtime.setLocalInputHeld(true, true);
    runtime.advance(STEP_MS);

    expect(dispatched).toEqual([[remote]]);
  });

  it.each([
    { timing: 'while text entry is open', dismissBeforeSend: false },
    { timing: 'after text entry closes before the send tick', dismissBeforeSend: true },
    { timing: 'alongside fresh host input after dismissal', dismissBeforeSend: true, freshMove: -1 },
  ])('keeps a per-seat release on the wire $timing', ({ dismissBeforeSend, freshMove }) => {
    const { runtime, controller, sent } = harness(perSeatManifest);
    runtime.setLocalPlayerIndex(1);
    startMatch(controller);
    runtime.advance(STEP_MS);
    runtime.acceptHostFrame({ playerIndex: 1, tick: 2, source: 'gamepad', actions: { move: 1 } });
    runtime.advance(STEP_MS);

    runtime.setLocalInputHeld(true, true);
    runtime.advance(STEP_MS);
    if (dismissBeforeSend) runtime.setLocalInputHeld(false);
    if (freshMove !== undefined) {
      runtime.acceptHostFrame({ playerIndex: 1, tick: 101, source: 'gamepad', actions: { move: freshMove } });
    }
    runtime.advance(STEP_MS);

    expect(sent.filter(({ type }) => type === 'net.inputs').at(-1)?.payload).toEqual({
      epoch: 'epoch-1',
      seat: 1,
      firstTick: 7,
      frames: [
        { seq: 7, tick: 7, axes: [freshMove ?? 0], buttons: 0 },
        { seq: 6, tick: 6, axes: [0], buttons: 0 },
        { seq: 5, tick: 5, axes: [1], buttons: 0 },
      ],
    });
  });

  it('lets every seat simulate in per-seat mode, whichever role it holds', () => {
    const { runtime, controller, dispatched, steps } = harness(perSeatManifest);
    expect(controller.mode).toBe('per-seat');
    expect(controller.stepLocally).toBe(true);

    controller.handleMessage('net.role', { role: 'peer' });
    expect(controller.stepLocally).toBe(true);
    startMatch(controller);
    runtime.advance(100);

    expect(steps.length).toBeGreaterThan(0);
    expect(dispatched.length).toBe(steps.length);
  });

  it('opens the start gate from a paused clock, before any step can run', () => {
    const { runtime, controller, steps, time } = harness(perSeatManifest);
    startMatch(controller, 10_000);
    expect(runtime.clock.paused).toBe(true);

    for (let elapsed = 0; elapsed < 10_100; elapsed += 100) {
      time.now = elapsed;
      runtime.advance(100);
    }

    expect(runtime.clock.paused).toBe(false);
    expect(steps.length).toBeGreaterThan(0);
    expect(controller.net.started).toBe(true);
    expect(controller.net.tick).toBeGreaterThan(0);
  });
});

describe('onFrame', () => {
  it('passes the interpolation alpha with each drawn frame', () => {
    const { runtime } = harness(hostManifest);
    const frames: [number, number][] = [];
    runtime.onFrame((dt, alpha) => frames.push([dt, alpha]));
    runtime.advance(STEP_MS * 1.5);
    expect(frames).toHaveLength(1);
    expect(frames[0]![0]).toBe(1 / 60);
    expect(frames[0]![1]).toBeCloseTo(0.5);
  });
});
