import { MessageChannel } from 'node:worker_threads';

import type { Envelope } from '@ogm/contracts/bridge';
import { afterEach, expect, it, vi } from 'vitest';
import { attachPort } from '../../iframe-bridge/src/port.js';

import { HostBridge } from './bridge.js';
import { harness, hello, ready } from './bridge.fixture.js';

afterEach(() => vi.useRealTimers());

it.each(['binary', 'legacy'] as const)('correlates a %s startup restore over actual message ports', async (format) => {
  const ports = new MessageChannel();
  const host = new HostBridge({
    iframe: document.createElement('iframe'),
    origin: 'https://games.test',
    hello,
    role: () => 'owner',
    monitorIntervalMs: 0,
    transportFactory: (_iframe, options) => attachPort(ports.port1 as unknown as MessagePort, options),
  });
  const game = attachPort(ports.port2 as unknown as MessagePort, {
    validate: (raw) => raw as Envelope<string, unknown>,
    onMessage: (request) => {
      if (request.t === 'save.restore')
        game.send({
          v: 1,
          id: 'restored',
          t: 'save.restored',
          replyTo: request.id,
          payload: format === 'legacy' ? {} : { save: request.payload },
        });
    },
  });
  try {
    game.send(ready());
    await host.whenReady;
    if (format === 'legacy') {
      const save = { saveSchemaVersion: 1, data: { room: 4 } };
      await expect(host.restoreSave(save, { allowLegacyAck: true })).resolves.toEqual(save);
      await expect(host.restoreSave(save)).rejects.toThrow('Save restore was not confirmed');
    } else {
      const bytes = new Uint8Array(16);
      bytes.set(new TextEncoder().encode('OGMSAV01'));
      const restored = await host.restoreSave({ saveSchemaVersion: 1, data: bytes });
      expect(Array.from(restored.data as Uint8Array)).toEqual(Array.from(bytes));
    }
  } finally {
    host.close();
    game.close();
    ports.port1.close();
    ports.port2.close();
  }
});
it('waits for the matching suspend acknowledgement within the portable flush budget', async () => {
  const { bridge, inbound, requests, requestTimeouts } = harness(() => 'player');
  inbound(ready());
  await bridge.whenReady;
  try {
    await expect(bridge.suspend()).resolves.toBeUndefined();
    expect(requests.at(-1)).toMatchObject({ t: 'lifecycle.suspend', payload: {} });
    expect(requestTimeouts.at(-1)).toBe(250);
  } finally {
    bridge.close();
  }
});

it('rejects an acknowledgement for a different suspend request', async () => {
  const { bridge, inbound } = harness(() => 'player', {}, false, {
    v: 1,
    id: 'other-ack',
    replyTo: 'another-request',
    t: 'lifecycle.suspend.ack',
    payload: {},
  });
  inbound(ready());
  await bridge.whenReady;
  try {
    await expect(bridge.suspend()).rejects.toThrow('Suspend was not acknowledged');
  } finally {
    bridge.close();
  }
});

it.each([
  [false, { code: 'apply_failed', message: 'The cellar is full', replyTo: 'design-1' }],
  [true, { code: 'owned-data-frame', message: 'The game could not communicate with the app.' }],
])('reports which message the game refused, but not in private play (%s)', async (ownedData, reported) => {
  const { bridge, inbound } = harness(() => 'owner', { ownedData });
  const failed = vi.fn();
  bridge.onError(failed);
  inbound(ready());
  await bridge.whenReady;
  const payload = { code: 'apply_failed', message: 'The cellar is full' };
  inbound({ v: 1, id: 'refusal', replyTo: 'design-1', t: 'error', payload });
  expect(failed.mock.calls).toStrictEqual([[reported]]);
  bridge.close();
});
