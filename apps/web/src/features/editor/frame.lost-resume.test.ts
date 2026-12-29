import { MessageChannel } from 'node:worker_threads';

import { HostBridge } from '@gm/host';
import { BRIDGE_MAX_MSGS_PER_S, hostToGameSchema } from '@ogm/contracts/bridge';
import type { DesignDoc } from '@ogm/contracts/browser';
import { attachPort } from '../../../../../packages/iframe-bridge/src/port';
import { afterEach, expect, it, vi } from 'vitest';

import { mountGameFrame } from './frame';

/*
 * #3861: the game throws away what arrives in a rush, for example after its page stood still. Both ends are the real
 * ones, with the limits they have in a browser.
 */
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
});

type Heard = { t: string; payload: Record<string, unknown> };

async function play() {
  const { port1, port2 } = new MessageChannel();
  const heard: Heard[] = [];
  const game = attachPort(port2 as unknown as MessagePort, {
    validate: (raw) => hostToGameSchema.safeParse(raw).data ?? null,
    onMessage: (message) => {
      if (message.t !== 'net.clock') heard.push(message as unknown as Heard);
    },
  });
  let bridge!: HostBridge;
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'https://games.test',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: (options) => {
      bridge = new HostBridge({
        iframe: document.createElement('iframe'),
        origin: 'https://games.test',
        hello: {
          protocol: 1,
          capabilities: [],
          mode: 'play',
          build: 'draft',
          playerIndex: 0,
          viewport: { w: 390, h: 844, dpr: 3, safe: [0, 0, 0, 0] },
        },
        role: () => 'owner',
        monitorIntervalMs: 0,
        transportFactory: (_iframe, port) => attachPort(port1 as unknown as MessagePort, port),
      });
      bridge.on('fault', (fault) => options.onFault?.(fault));
      return {
        bridge,
        on: bridge.on.bind(bridge),
        send: bridge.send.bind(bridge),
        setMode: () => undefined,
        setSettings: () => undefined,
        dispose: () => bridge.close(),
      } as ReturnType<NonNullable<Parameters<typeof mountGameFrame>[0]['create']>>;
    },
  });
  cleanups.push(() => game.close(), controller.dispose);
  const manifest = {
    id: 'game',
    sdk: '^1.0.0',
    title: 'Game',
    inputs: { actions: { move: 'stick' } },
    presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
    view: 'iso',
    dimension: '3d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    overrides: { aliases: {}, retired: [] },
  };
  game.send({ v: 1, id: 'ready', t: 'ready', payload: { protocol: 1, manifest, marks: [['boot', 1]] } });
  await bridge.whenReady;

  /** `messages` arrive behind as many as the game takes at once. Its clock stands still, so nothing refills. */
  const inARush = async (messages: () => void) => {
    const now = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now);
    for (let n = 0; n < BRIDGE_MAX_MSGS_PER_S; n += 1) bridge.send('net.clock', { clientMs: n, serverMs: n, rttMs: 1 });
    messages();
    await vi.waitFor(() => expect(game.stats().dropped.rateLimited).toBeGreaterThan(0));
    clock.mockRestore();
  };
  const told = () => heard.map(({ t }) => t);
  return { controller, heard, told, inARush };
}

const seat = { seat: 0, userId: 'seat-0', name: 'A', team: 0, connected: true, ready: true, forfeited: false };
const start = {
  epoch: 'match-1',
  mode: 'per-seat',
  startAt: 1,
  seed: 1,
  primarySeat: 0,
  seats: [{ ...seat, spectator: false }],
};
const room = (t: string, payload: unknown) => ({ v: 1 as const, id: `room-${t}`, t, payload });

it('says resume once more, so a game whose resume was lost goes on by itself', async () => {
  const { controller, told, inARush } = await play();
  controller.pause();
  await inARush(() => controller.resume());
  expect(told()).not.toContain('lifecycle.resume');
  await vi.waitFor(() => expect(told().at(-1)).toBe('lifecycle.resume'), { timeout: 5_000 });
});

it('says once more which match is on and that it goes on', async () => {
  const { controller, heard, told, inARush } = await play();
  await inARush(() => {
    controller.sendRoomMessage(room('net.start', start));
    controller.sendRoomMessage(room('net.seats', { epoch: 'match-1', seats: [{ ...start.seats[0], name: 'B' }] }));
    controller.sendRoomMessage(room('net.resume', { epoch: 'match-1' }));
  });
  expect(told()).toEqual([]);
  await vi.waitFor(() => expect(told()).toEqual(['net.start', 'net.resume']), { timeout: 5_000 });
  expect(heard[0]!.payload).toMatchObject({ epoch: 'match-1', seats: [{ name: 'B' }] });
});

it('leaves out a match that has ended', async () => {
  const { controller, told, inARush } = await play();
  controller.sendRoomMessage(room('net.start', start));
  controller.sendRoomMessage(room('net.epoch.end', { epoch: 'match-1', tick: 1 }));
  await vi.waitFor(() => expect(told()).toHaveLength(2));
  await inARush(() => controller.pause());
  await vi.waitFor(() => expect(told().at(-1)).toBe('lifecycle.pause'), { timeout: 5_000 });
  expect(told()).toEqual(['net.start', 'net.epoch.end', 'lifecycle.pause']);
});
