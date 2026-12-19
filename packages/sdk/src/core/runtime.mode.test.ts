import type { ActionFrame, GameInstance, GameManifest, MultiplayerHooksV2 } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { FixedClock, STEP_MS } from './clock.js';
import { EventRing } from './events.js';
import type { SdkHostApi } from './host-api.js';
import { RuntimeImpl } from './runtime.js';
import { createNetController, type NetController } from '../net/index.js';

const perSeatManifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;
const hostManifest = { inputs: { actions: { move: 'axis' } } } as unknown as GameManifest;

const hooks: MultiplayerHooksV2 = {
  spawn() {},
  despawn() {},
  snapshot: () => ({ tick: 0, state: {} }),
  applySnapshot() {},
  hud: () => ({}),
  capture: () => ({ tick: 0, state: {} }),
  restore() {},
  digest: () => [0],
};

function harness(manifest: GameManifest) {
  const dispatched: ActionFrame[][] = [];
  const steps: number[] = [];
  const sent: { type: string; payload: unknown }[] = [];
  const clock = new FixedClock();
  const runtime = new RuntimeImpl(
    { net: hooks } as unknown as GameInstance<unknown, unknown>,
    {
      dispatchInput: (frames: ActionFrame[]) => dispatched.push([...frames]),
      settings: { onChange: () => () => undefined },
      textEntry: { open: async () => null },
    } as unknown as SdkHostApi,
    'draft',
    'play',
    new EventRing(),
    () => undefined,
    clock,
  );
  const time = { now: 0 };
  const controller = createNetController({
    manifest,
    hooks,
    localPlayerIndex: 1,
    send: (type, payload) => sent.push({ type, payload }),
    acceptInput: () => undefined,
    syncPlayers: () => undefined,
    setLocalPlayerIndex: () => undefined,
    recordEvent: () => undefined,
    now: () => time.now,
    pauseClock: () => runtime.clock.pause(),
    resumeClock: () => runtime.clock.resume(),
    resetClock: (tick) => runtime.clock.reset(tick),
  });
  runtime.installNet(controller);
  runtime.onStep(() => steps.push(runtime.clock.tick));
  return { runtime, controller: controller as NetController, dispatched, steps, sent, time };
}

const start = () => ({
  epoch: 'epoch-1',
  mode: 'per-seat' as const,
  seed: 1,
  startAt: 0,
  primarySeat: 0,
  seats: [0, 1].map((seat) => ({
    seat,
    userId: `u${seat}`,
    name: `P${seat}`,
    team: 0,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
  })),
});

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
    controller.handleMessage('net.start', start());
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
        { seq: 3, tick: 7, axes: [freshMove ?? 0], buttons: 0 },
        { seq: 2, tick: 6, axes: [0], buttons: 0 },
        { seq: 1, tick: 5, axes: [1], buttons: 0 },
      ],
    });
  });

  it('lets every seat simulate in per-seat mode, whichever role it holds', () => {
    const { runtime, controller, dispatched, steps } = harness(perSeatManifest);
    expect(controller.mode).toBe('per-seat');
    expect(controller.stepLocally).toBe(true);

    controller.handleMessage('net.role', { role: 'peer' });
    expect(controller.stepLocally).toBe(true);
    controller.handleMessage('net.start', start());
    runtime.advance(100);

    expect(steps.length).toBeGreaterThan(0);
    expect(dispatched.length).toBe(steps.length);
  });

  it('opens the start gate from a paused clock, before any step can run', () => {
    const { runtime, controller, steps, time } = harness(perSeatManifest);
    controller.handleMessage('net.start', { ...start(), startAt: 10_000 });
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
