import type { ActionFrame, GameManifest } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { decodeInputFrame } from './input-codec.js';
import { createNetController } from './index.js';
import { createFixtureGame } from './test/fixture-game.js';

const actions = { move: 'stick', left: 'button', rotateCW: 'button' } as const;

function client(net: GameManifest['net'], local: number) {
  const send = vi.fn();
  const controller = createNetController({
    manifest: { inputs: { actions }, ...(net ? { net } : {}) } as unknown as GameManifest,
    hooks: createFixtureGame([0, 1]),
    localPlayerIndex: 0,
    send,
    acceptInput: vi.fn(),
    syncPlayers: vi.fn(),
    setLocalPlayerIndex: vi.fn(),
    recordEvent: vi.fn(),
    now: () => 0,
  });
  const players = [0, 1].map((playerIndex) => ({ playerIndex, name: `P${playerIndex}`, connected: true }));
  controller.handleMessage('net.players', { local, players });
  return { controller, send };
}

const frame = (playerIndex: number, source: ActionFrame['source'], held: ActionFrame['actions']): ActionFrame => ({
  playerIndex,
  tick: 1,
  source,
  actions: held,
});
/* The host numbers touch and gamepads from player 0. The keyboard already has the seat's own number. */
const devices = () => [frame(0, 'touch', { move: { x: -1, y: 0 }, left: true }), frame(1, 'keyboard', { left: false })];

it("plays a guest's touch input on the guest's own seat and leaves the first seat to its player", () => {
  const { controller, send } = client({ authority: 'per-seat', maxSeats: 2 } as GameManifest['net'], 1);
  const seat = (index: number) => ({
    seat: index,
    userId: `u${index}`,
    name: `P${index}`,
    team: 0,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
  });
  const start = { epoch: 'e', mode: 'per-seat', startAt: 0, seed: 1, primarySeat: 0, seats: [seat(0), seat(1)] };
  controller.handleMessage('net.start', start);
  /* Input leaves in batches, a few ticks ahead of the step that plays it. */
  for (let tick = 1; tick <= 4; tick += 1) {
    const frames = devices().map((sampled) => ({ ...sampled, tick }));
    controller.beforeStep(tick, frames);
    expect(frames.map(({ playerIndex }) => playerIndex)).toEqual([1]);
  }
  const sent = send.mock.calls.filter(([type]) => type === 'net.inputs').map(([, payload]) => payload);
  expect(sent.map((payload) => payload.seat)).toEqual(expect.arrayContaining([1]));
  const newest = sent.at(-1).frames.at(-1);
  expect(decodeInputFrame({ ...newest, playerIndex: 1 }, actions).actions).toEqual({
    move: { x: -1, y: 0 },
    left: true,
    rotateCW: false,
  });
});

it("sends a v1 peer's touch input as the peer's own", () => {
  const { controller, send } = client(undefined, 1);
  controller.handleMessage('net.role', { role: 'peer' });
  controller.handleLocalFrames(devices());
  const [, { f }] = send.mock.calls.find(([type]) => type === 'net.input')!;
  expect(decodeInputFrame({ ...f, playerIndex: 1 }, actions).actions).toMatchObject({
    move: { x: -1, y: 0 },
    left: true,
  });
});

it('leaves local players apart while there is no room', () => {
  const { controller } = client({ authority: 'per-seat', maxSeats: 2 } as GameManifest['net'], 0);
  controller.handleMessage('net.room.detached', {});
  const frames = [frame(0, 'gamepad', { left: true }), frame(1, 'gamepad', { left: false })];
  controller.beforeStep(1, frames);
  expect(frames.map(({ playerIndex }) => playerIndex)).toEqual([0, 1]);
});
