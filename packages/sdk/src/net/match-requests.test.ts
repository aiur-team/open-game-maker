import type { GameManifest } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createNetController } from './index.js';
import { createFixtureGame } from './test/fixture-game.js';

/*
 * A room keeps a finished match open until its primary seat ends it, and refuses the next start until then. Nothing
 * in the SDK could, so a rematch never started (open-games#2040).
 */
function client(localPlayerIndex: number, authority: 'per-seat' | 'host' = 'per-seat') {
  const send = vi.fn();
  const controller = createNetController({
    manifest: { inputs: { actions: {} }, net: { authority, maxSeats: 2 } } as unknown as GameManifest,
    hooks: createFixtureGame([0, 1]),
    localPlayerIndex,
    send,
    acceptInput: () => undefined,
    syncPlayers: () => undefined,
    setLocalPlayerIndex: () => undefined,
    recordEvent: () => undefined,
    now: () => 0,
  });
  const start = (epoch: string) =>
    controller.handleMessage('net.start', {
      epoch,
      mode: 'per-seat',
      seed: 1,
      startAt: 1_000,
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
  const ends = () => send.mock.calls.filter(([type]) => type === 'net.end.request').map(([, payload]) => payload);
  return { controller, net: controller.net, start, ends };
}

describe('gm.net.requestEnd', () => {
  it('asks the room to end the running match, and a second match by its own epoch', () => {
    const { controller, net, start, ends } = client(0);
    start('epoch-1');
    net.requestEnd();
    controller.handleMessage('net.epoch.end', { epoch: 'epoch-1', tick: 9 });
    expect(net.started).toBe(false);
    net.requestEnd();
    expect(ends()).toEqual([{ epoch: 'epoch-1' }]);

    start('epoch-2');
    net.requestEnd();
    expect(ends()).toEqual([{ epoch: 'epoch-1' }, { epoch: 'epoch-2' }]);
  });

  it('never ends the next match with a late call from the finished one', () => {
    const { controller, net, start, ends } = client(0);
    start('epoch-1');
    const finished = net.epoch;
    controller.handleMessage('net.epoch.end', { epoch: 'epoch-1', tick: 9 });
    start('epoch-2');
    net.requestEnd(finished);
    expect(ends()).toEqual([]);
  });

  it('counts from the primary seat only, and from the next one once the primary has left', () => {
    const { controller, net, start, ends } = client(1);
    start('epoch-1');
    net.requestEnd();
    expect(ends()).toEqual([]);

    controller.handleMessage('net.primary', { epoch: 'epoch-1', seat: 1 });
    net.requestEnd();
    expect(ends()).toEqual([{ epoch: 'epoch-1' }]);
  });

  it('does nothing in solo play, in host authority or after the game closed', () => {
    const solo = client(0);
    solo.net.requestEnd();
    const host = client(0, 'host');
    host.net.requestEnd();
    const closed = client(0);
    closed.start('epoch-1');
    closed.controller.dispose();
    closed.net.requestEnd();
    for (const { ends } of [solo, host, closed]) expect(ends()).toEqual([]);
  });
});
