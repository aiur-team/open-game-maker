import { BRIDGE_MAX_MSGS_PER_S } from '@ogm/contracts/bridge';
import { expect, it, vi } from 'vitest';

import { attachPort } from '../src/port.js';
import { closePorts, ports, validate } from './helpers.js';

function bundle(size: number) {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('OGMSAV01'));
  bytes[size - 1] = 255;
  return bytes;
}

it('transports a bounded binary save without serializing the bytes to JSON', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const sender = attachPort(left, { validate, onMessage: vi.fn() });
  const receiver = attachPort(right, { validate, onMessage: received });
  const backing = new Uint8Array(2 * 1024 * 1024);
  const bytes = backing.subarray(1, 1 + 1024 * 1024);
  bytes.set(bundle(bytes.byteLength));
  try {
    sender.send({ v: 1, id: 's1', t: 'save.write', payload: { saveSchemaVersion: 1, data: bytes } });
    await vi.waitFor(() => expect(received).toHaveBeenCalledOnce());
    const delivered: Uint8Array = received.mock.calls[0]?.[0].payload.data;
    expect(Buffer.compare(Buffer.from(delivered), Buffer.from(bytes))).toBe(0);
    expect(delivered.buffer.byteLength).toBe(bytes.byteLength);
    expect(delivered.byteOffset).toBe(0);
  } finally {
    sender.close();
    receiver.close();
    closePorts(left, right);
  }
});

it('refuses oversized binary saves and binary data on unrelated messages', () => {
  const [left, right] = ports();
  const bridge = attachPort(left, { validate, onMessage: vi.fn() });
  expect(() =>
    bridge.send({ v: 1, id: 'valid', t: 'save.write', payload: { saveSchemaVersion: 1, data: bundle(512 * 1024) } }),
  ).not.toThrow();
  expect(() =>
    bridge.send({
      v: 1,
      id: 's1',
      t: 'save.write',
      payload: { saveSchemaVersion: 1, data: bundle(8 * 1024 * 1024 + 1) },
    }),
  ).toThrow();
  expect(() => bridge.send({ v: 1, id: 'x1', t: 'other', payload: { data: bundle(512 * 1024) } })).toThrow();
  bridge.close();
  closePorts(left, right);
});

it('retains the newest checkpoint when binary saves arrive faster than the limit', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const sender = attachPort(left, { validate, onMessage: vi.fn() });
  const receiver = attachPort(right, { validate, onMessage: received });
  const deliveries = [];
  for (let n = 0; n < 6; n++) {
    const bytes = bundle(16);
    bytes[8] = n;
    deliveries.push(
      sender.send({ v: 1, id: `s${n}`, t: 'save.write', payload: { saveSchemaVersion: 1, data: bytes } }),
    );
    bytes[8] = 99;
  }
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(5), { timeout: 2_000 });
  expect(received.mock.calls.at(-1)?.[0].payload.data[8]).toBe(5);
  expect(await deliveries[4]).toBe(false);
  expect(await deliveries[5]).toBe(true);
  sender.close();
  receiver.close();
  closePorts(left, right);
});

it('correlates binary capture and restore replies over actual ports', async () => {
  const [left, right] = ports();
  const bytes = bundle(4096);
  const host = attachPort(left, { validate, onMessage: vi.fn() });
  const game = attachPort(right, {
    validate,
    onMessage: (request) => {
      if (request.t === 'save.capture')
        game.send({
          v: 1,
          id: 'captured',
          t: 'save.captured',
          replyTo: request.id,
          payload: { save: { saveSchemaVersion: 1, data: bytes } },
        });
      if (request.t === 'save.restore')
        game.send({
          v: 1,
          id: 'restored',
          t: 'save.restored',
          replyTo: request.id,
          payload: { save: request.payload },
        });
    },
  });
  const captured = await host.request<{ payload: { save: { data: Uint8Array } } }>({
    v: 1,
    id: 'capture',
    t: 'save.capture',
    payload: {},
  });
  expect(Array.from(captured.payload.save.data)).toEqual(Array.from(bytes));
  const restored = await host.request<{ payload: { save: { data: Uint8Array } } }>({
    v: 1,
    id: 'restore',
    t: 'save.restore',
    payload: { saveSchemaVersion: 1, data: bytes },
  });
  expect(Array.from(restored.payload.save.data)).toEqual(Array.from(bytes));
  host.close();
  game.close();
  closePorts(left, right);
});

it('delivers every correlated binary reply in a capture burst', async () => {
  const [left, right] = ports();
  const host = attachPort(left, { validate, onMessage: vi.fn(), now: () => 0 });
  const game = attachPort(right, {
    validate,
    onMessage: (request) => {
      game.send({
        v: 1,
        id: `reply-${request.id}`,
        t: 'save.captured',
        replyTo: request.id,
        payload: { save: { saveSchemaVersion: 1, data: bundle(16) } },
      });
    },
  });
  const captures = Array.from({ length: 5 }, (_, index) =>
    host.request({ v: 1, id: `capture-${index}`, t: 'save.capture', payload: {} }, 100),
  );
  expect(await Promise.allSettled(captures)).toEqual(
    Array.from({ length: 5 }, () => expect.objectContaining({ status: 'fulfilled' })),
  );
  host.close();
  game.close();
  closePorts(left, right);
});

it('applies the receive budget to unsolicited binary replies', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const receiver = attachPort(right, { validate, onMessage: received, now: () => 0 });
  try {
    for (let n = 0; n <= BRIDGE_MAX_MSGS_PER_S; n++) {
      left.postMessage({ kind: 'ogm.save.binary.v1', type: 'save.captured', metadata: '{}', bytes: bundle(16) });
    }
    await vi.waitFor(() => expect(receiver.stats().dropped.rateLimited).toBe(1));
    expect(received).not.toHaveBeenCalled();
  } finally {
    receiver.close();
    closePorts(left, right);
  }
});

it('keeps a migration ahead of later checkpoints in a transfer burst', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const sender = attachPort(left, { validate, onMessage: vi.fn() });
  const receiver = attachPort(right, { validate, onMessage: received });
  for (let n = 0; n < 6; n++) {
    sender.send({
      v: 1,
      id: `s${n}`,
      t: 'save.write',
      payload: { saveSchemaVersion: 1, data: bundle(16), reason: n === 4 ? 'migration' : 'checkpoint' },
    });
  }
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(6), { timeout: 2_000 });
  expect(received.mock.calls.slice(-2).map(([event]) => event.payload.reason)).toEqual(['migration', 'checkpoint']);
  sender.close();
  receiver.close();
  closePorts(left, right);
});

it('discards a delayed checkpoint when the host requests an explicit restore', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const gameMessages = vi.fn();
  const sender = attachPort(left, { validate, onMessage: gameMessages });
  const receiver = attachPort(right, { validate, onMessage: received });
  const deliveries = Array.from({ length: 5 }, (_, n) =>
    sender.send({ v: 1, id: `s${n}`, t: 'save.write', payload: { saveSchemaVersion: 1, data: bundle(16) } }),
  );
  receiver.send({ v: 1, id: 'restore', t: 'save.restore', payload: { saveSchemaVersion: 1, data: bundle(16) } });
  await vi.waitFor(() => expect(gameMessages).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(received).toHaveBeenCalledTimes(4);
  expect(await deliveries[4]).toBe(false);
  sender.close();
  receiver.close();
  closePorts(left, right);
});

it('keeps snapshot order when a migration arrives after a newer capture reply', async () => {
  const [left, right] = ports();
  let now = 0;
  const received = vi.fn();
  const host = attachPort(left, { validate, onMessage: received });
  const game = attachPort(right, {
    validate,
    now: () => now,
    onMessage: (request) => {
      if (request.t === 'save.capture')
        game.send({
          v: 1,
          id: 'final',
          t: 'save.captured',
          replyTo: request.id,
          payload: { save: { saveSchemaVersion: 1, data: bundle(16) } },
        });
    },
  });
  for (let n = 0; n < 5; n++)
    game.send({
      v: 1,
      id: `s${n}`,
      t: 'save.write',
      payload: { saveSchemaVersion: 1, data: bundle(16), reason: n === 4 ? 'migration' : 'checkpoint' },
    });
  const captured = await host.request<{ payload: { save: { _ogmOrder: { stream: string; sequence: number } } } }>({
    v: 1,
    id: 'capture',
    t: 'save.capture',
    payload: {},
  });
  now = 1_000;
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(5), { timeout: 2_000 });
  const delayed = received.mock.calls.at(-1)![0].payload._ogmOrder as { stream: string; sequence: number };
  expect(delayed.stream).toBe(captured.payload.save._ogmOrder.stream);
  expect(delayed.sequence).toBeLessThan(captured.payload.save._ogmOrder.sequence);
  host.close();
  game.close();
  closePorts(left, right);
});

it('reserves binary-save capacity after ordinary bridge traffic exhausts its budget', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const sender = attachPort(left, { validate, onMessage: vi.fn() });
  const receiver = attachPort(right, { validate, onMessage: received, now: () => 0 });
  for (let n = 0; n < 120; n++) sender.send({ v: 1, id: `m${n}`, t: 'test.message', payload: {} });
  sender.send({ v: 1, id: 'save', t: 'save.write', payload: { saveSchemaVersion: 1, data: bundle(16) } });
  await vi.waitFor(() => expect(received.mock.calls.some(([event]) => event.id === 'save')).toBe(true));
  sender.close();
  receiver.close();
  closePorts(left, right);
});

it('retains the final save when the receiver handles delayed messages as a burst', async () => {
  const [left, right] = ports();
  let senderNow = 0;
  let receiverNow = 0;
  const received = vi.fn();
  const sender = attachPort(left, { validate, onMessage: vi.fn(), now: () => senderNow });
  const receiver = attachPort(right, { validate, onMessage: received, now: () => receiverNow });
  for (let n = 0; n < 5; n++) {
    if (n === 4) senderNow = 300;
    sender.send({ v: 1, id: `s${n}`, t: 'save.write', payload: { saveSchemaVersion: 1, data: bundle(16) } });
  }
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(4));
  receiverNow = 1_000;
  await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(5), { timeout: 2_000 });
  expect(received.mock.calls.at(-1)?.[0].id).toBe('s4');
  sender.close();
  receiver.close();
  closePorts(left, right);
});

it('rejects an oversized untrusted reason before retaining a binary transfer', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const receiver = attachPort(right, { validate, onMessage: received });
  left.postMessage({
    kind: 'ogm.save.binary.v1',
    type: 'save.write',
    reason: 'x'.repeat(100_000),
    metadata: '{}',
    bytes: bundle(16),
  });
  await vi.waitFor(() => expect(receiver.stats().dropped.invalid).toBe(1));
  expect(received).not.toHaveBeenCalled();
  receiver.close();
  closePorts(left, right);
});

it('rejects a received save view that does not cover its buffer', async () => {
  const [left, right] = ports();
  const received = vi.fn();
  const receiver = attachPort(right, { validate, onMessage: received });
  try {
    const bytes = new Uint8Array(32).subarray(1, 17);
    bytes.set(bundle(bytes.byteLength));
    left.postMessage({
      kind: 'ogm.save.binary.v1',
      type: 'save.write',
      metadata: JSON.stringify({ v: 1, id: 'save', t: 'save.write', payload: { saveSchemaVersion: 1, data: null } }),
      bytes,
    });
    await vi.waitFor(() => expect(receiver.stats().received + receiver.stats().dropped.invalid).toBe(1));
    expect(received).not.toHaveBeenCalled();
    expect(receiver.stats().dropped.invalid).toBe(1);
  } finally {
    receiver.close();
    closePorts(left, right);
  }
});
