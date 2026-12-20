import type { ActionFrame, GameInstance, GameManifest, MultiplayerHooksV2 } from '@ogm/contracts';

import { FixedClock } from '../../core/clock.js';
import { EventRing } from '../../core/events.js';
import type { SdkHostApi } from '../../core/host-api.js';
import { RuntimeImpl } from '../../core/runtime.js';
import { createNetController, type NetController } from '../index.js';

export const perSeatManifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;
export const hostManifest = { inputs: { actions: { move: 'axis' } } } as unknown as GameManifest;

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

export function harness(manifest: GameManifest) {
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

const start = (startAt: number) => ({
  epoch: 'epoch-1',
  mode: 'per-seat' as const,
  seed: 1,
  startAt,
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

/** Starts a match against a player whose input for the first 12 ticks is already here: no tick runs without it. */
export function startMatch(controller: NetController, startAt = 0): void {
  controller.handleMessage('net.start', start(startAt));
  const frames = Array.from({ length: 12 }, (_, at) => ({ seq: 12 - at, tick: 12 - at, axes: [0], buttons: 0 }));
  controller.handleMessage('net.inputs', { epoch: 'epoch-1', seat: 0, firstTick: 12, frames });
}
