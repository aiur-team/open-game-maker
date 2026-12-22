import { MessageChannel } from 'node:worker_threads';

import { BRIDGE_MAX_BYTES, BRIDGE_MAX_MSGS_PER_S, hostToGameSchema } from '@ogm/contracts/bridge';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachPort } from '../../iframe-bridge/src/port.js';

import { HostBridge } from './bridge.js';
import { harness, hello, ready } from './bridge.fixture.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The app's bridge and a game's own end of it, with the limits both have in a browser. */
async function connect(ownedData = false) {
  const { port1, port2 } = new MessageChannel();
  const host = new HostBridge({
    iframe: document.createElement('iframe'),
    origin: 'https://games.test',
    hello,
    ownedData,
    role: () => 'owner',
    monitorIntervalMs: 0,
    transportFactory: (_iframe, options) => attachPort(port1 as unknown as MessagePort, options),
  });
  const received = vi.fn();
  const game = attachPort(port2 as unknown as MessagePort, {
    validate: (raw) => hostToGameSchema.safeParse(raw).data ?? null,
    onMessage: received,
  });
  const errors: string[] = [];
  const faults: string[] = [];
  host.onError(({ code, message }) => errors.push(`${code}: ${message}`));
  host.on('fault', ({ message }) => faults.push(message));
  cleanups.push(() => {
    host.close();
    game.close();
  });
  game.send(ready());
  await host.whenReady;
  return { host, game, received, errors, faults, raw: (data: string) => port2.postMessage(data) };
}

describe('a lost message', () => {
  it('does not end the game when it was one too many after a freeze', async () => {
    const { host, received, errors, faults } = await connect();
    const sent = BRIDGE_MAX_MSGS_PER_S + 500;
    for (let n = 0; n < sent; n += 1) host.send('net.clock', { clientMs: n, serverMs: n, rttMs: 1 });
    await vi.waitFor(() => expect(faults).toEqual(['dropped: rateLimited']));
    expect(errors).toEqual([]);
    // The limit holds as before.
    expect(received.mock.calls.length).toBeLessThan(sent);
  });

  it.each([
    ['of a kind the app does not know', JSON.stringify({ v: 1, id: 'new-1', t: 'net.something.new', payload: {} })],
    ['that is broken', '{"v":1,"id":"broken-1","t":"host.pause","payload":'],
    ['that is too large', 'x'.repeat(BRIDGE_MAX_BYTES + 1)],
  ])('does not end the game when it was one %s, and is never acted on', async (_kind, message) => {
    const { host, errors, faults, raw } = await connect();
    const acted = vi.fn();
    for (const type of ['net.something.new', 'host.pause']) host.on(type as 'host.pause', acted);
    raw(message);
    await vi.waitFor(() => expect(faults).toEqual(['dropped: invalid']));
    expect(errors).toEqual([]);
    expect(acted).not.toHaveBeenCalled();
    expect(host.dropped).toBe(1);
  });

  it('stays unmentioned in private play, and does not end the game there either', async () => {
    const { errors, faults, game, host, raw } = await connect(true);
    raw('{');
    await vi.waitFor(() => expect(game.stats().dropped.invalid).toBe(1));
    const paused = vi.fn();
    host.on('host.pause', paused);
    game.send({ v: 1, id: 'later', t: 'host.pause', payload: {} });
    await vi.waitFor(() => expect(paused).toHaveBeenCalled());
    expect(errors).toEqual([]);
    expect(faults).toEqual([]);
  });
});

describe('a message the game failed on', () => {
  const viewport = {
    w: 390,
    h: 844,
    dpr: 3,
    orientation: 'portrait' as const,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const start = {
    epoch: 'match-1',
    mode: 'per-seat' as const,
    startAt: 1,
    seed: 1,
    primarySeat: 0,
    seats: [
      { seat: 0, userId: 'a', name: 'A', team: 0, connected: true, ready: true, forfeited: false, spectator: false },
    ],
  };

  async function running() {
    const { bridge, inbound } = harness(() => 'owner');
    cleanups.push(() => bridge.close());
    const errors = vi.fn();
    const faults = vi.fn();
    bridge.onError(errors);
    bridge.on('fault', faults);
    inbound(ready());
    await bridge.whenReady;
    const answer = (code: string, replyTo?: string) =>
      inbound({ v: 1, id: 'e1', t: 'error', payload: { code, message: 'TypeError: x' }, ...(replyTo && { replyTo }) });
    return { bridge, errors, faults, answer };
  }

  it('does not end the game, which runs on', async () => {
    const { bridge, errors, faults, answer } = await running();
    answer('runtime_failed', bridge.sendTracked('viewport', viewport));
    expect(errors).not.toHaveBeenCalled();
    expect(faults).toHaveBeenCalledExactlyOnceWith({ kind: 'error', message: 'runtime_failed: TypeError: x' });
  });

  it('ends the game when it stands still or misses its match without it', async () => {
    const { bridge, errors, faults, answer } = await running();
    for (const id of [
      bridge.sendTracked('lifecycle.resume', {}),
      bridge.sendTracked('mode.set', { mode: 'play' }),
      bridge.sendTracked('net.start', start),
      bridge.sendTracked('net.resume', {}),
      bridge.sendTracked('net.recovery', { epoch: 'match-1', scope: 'shared', tick: 1 }),
    ]) {
      errors.mockClear();
      answer('runtime_failed', id);
      expect(errors).toHaveBeenCalledExactlyOnceWith({ code: 'runtime_failed', message: 'TypeError: x', replyTo: id });
    }
    expect(faults).not.toHaveBeenCalled();
  });

  it.each(['runtime_failed', 'boot_failed'])('is not what a crash looks like: %s alone ends the game', async (code) => {
    const { errors, faults, answer } = await running();
    answer(code);
    expect(errors).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code }));
    expect(faults).not.toHaveBeenCalled();
  });
});
