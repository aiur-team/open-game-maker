import { BRIDGE_MAX_BYTES, BRIDGE_MAX_MSGS_PER_S, LIMITS_V2 } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BridgeError } from '../src/errors.js';
import { TokenBucket } from '../src/limits.js';
import { attachPort, LARGE_SCENE_MAX_CHARS } from '../src/port.js';
import { closePorts, message, nextData, ports, validate } from './helpers.js';

const opened: MessagePort[] = [];
afterEach(() => closePorts(...opened.splice(0)));

describe('bridge limits', () => {
  it('accepts exactly the maximum JSON length and drops one character more', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const onMessage = vi.fn();
    const bridge = attachPort(local, { validate, onMessage });
    const base = JSON.stringify({ ...message('cap'), payload: '' });
    const atCap = JSON.stringify({ ...message('cap'), payload: 'x'.repeat(BRIDGE_MAX_BYTES - base.length) });

    expect(atCap).toHaveLength(BRIDGE_MAX_BYTES);
    peer.postMessage(atCap);
    peer.postMessage(`${atCap}x`);

    await vi.waitFor(() => expect(bridge.stats().dropped.tooLarge).toBe(1));
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it('accepts a second of messages, drops the next one, then refills after one second', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    let now = 0;
    const onMessage = vi.fn();
    const bridge = attachPort(local, { validate, onMessage, now: () => now });

    for (let i = 0; i <= BRIDGE_MAX_MSGS_PER_S; i += 1) peer.postMessage(JSON.stringify(message(`m${i}`)));
    await vi.waitFor(() => expect(bridge.stats().dropped.rateLimited).toBe(1));
    expect(onMessage).toHaveBeenCalledTimes(BRIDGE_MAX_MSGS_PER_S);

    now += 1000;
    peer.postMessage(JSON.stringify(message('refilled')));
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalledTimes(BRIDGE_MAX_MSGS_PER_S + 1));
  });

  /* open-games #1528: four players' moves went over the limit, and the repairs that followed closed a player's game. */
  it('carries a second of play from everyone else in a full room, beside the ordinary messages', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const onMessage = vi.fn();
    const bridge = attachPort(local, { validate, onMessage, now: () => 0 });
    const others = LIMITS_V2.maxPlayersCeiling - 1;
    const sent = 120 + others * (LIMITS_V2.inputsPerSec + LIMITS_V2.statePerSec);

    for (let i = 0; i < sent; i += 1) peer.postMessage(JSON.stringify(message(`m${i}`)));
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalledTimes(sent));
    expect(bridge.stats().dropped.rateLimited).toBe(0);
  });

  it('throws before posting an oversized outbound envelope', () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const bridge = attachPort(local, { validate, onMessage: vi.fn() });

    expect(() => bridge.send({ ...message('large'), payload: 'x'.repeat(BRIDGE_MAX_BYTES) })).toThrowError(
      new BridgeError('too_large'),
    );
    expect(bridge.stats().sent).toBe(0);
  });

  it('allows a large scene request only on an opted-in receiver', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const hostMessage = vi.fn();
    const gameMessage = vi.fn();
    const host = attachPort(local, { validate, onMessage: hostMessage });
    const game = attachPort(peer, { validate, onMessage: gameMessage, allowLargeScene: true });
    const scene = { ...message('scene'), t: 'editor.scene.load', payload: 'x'.repeat(BRIDGE_MAX_BYTES) };

    host.send(scene);
    await vi.waitFor(() => expect(gameMessage).toHaveBeenCalledWith(scene));
    game.send(scene);
    await vi.waitFor(() => expect(host.stats().dropped.tooLarge).toBe(1));
    expect(hostMessage).not.toHaveBeenCalledWith(scene);

    local.postMessage(JSON.stringify({ ...scene, t: 'other' }));
    local.postMessage(JSON.stringify({ ...scene, replyTo: 'unrelated' }));
    await vi.waitFor(() => expect(game.stats().dropped.tooLarge).toBe(2));
    expect(gameMessage.mock.calls.filter(([envelope]) => envelope.t === 'editor.scene.load')).toEqual([[scene]]);

    expect(() => host.send({ ...scene, payload: 'x'.repeat(LARGE_SCENE_MAX_CHARS) })).toThrowError(
      new BridgeError('too_large'),
    );
  });

  it('accepts a large frame only as the reply to a pending still request', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const onMessage = vi.fn();
    const bridge = attachPort(local, { validate, onMessage });
    const image = 'x'.repeat(BRIDGE_MAX_BYTES);
    peer.postMessage(JSON.stringify({ v: 1, id: 'unsolicited', t: 'capture.frame', payload: { image } }));
    await vi.waitFor(() => expect(bridge.stats().dropped.tooLarge).toBe(1));
    const result = bridge.request({ v: 1, id: 'still', t: 'capture.still', payload: {} });
    peer.postMessage(JSON.stringify({ v: 1, id: 'wrong', t: 'other', replyTo: 'still', payload: { image } }));
    await vi.waitFor(() => expect(bridge.stats().dropped.tooLarge).toBe(2));
    peer.postMessage(JSON.stringify({ v: 1, id: 'frame', t: 'capture.frame', replyTo: 'still', payload: { image } }));
    await expect(result).resolves.toMatchObject({ id: 'frame' });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('sends a large capture reply without increasing other message limits', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const bridge = attachPort(local, { validate, onMessage: vi.fn() });
    const reply = nextData(peer);
    bridge.send({
      v: 1,
      id: 'frame',
      t: 'capture.frame',
      replyTo: 'still',
      payload: { image: 'x'.repeat(BRIDGE_MAX_BYTES) },
    });
    expect(JSON.parse((await reply) as string)).toMatchObject({ t: 'capture.frame', replyTo: 'still' });
    expect(() =>
      bridge.send({ v: 1, id: 'frame', t: 'capture.frame', payload: { image: 'x'.repeat(BRIDGE_MAX_BYTES) } }),
    ).toThrowError(new BridgeError('too_large'));
  });

  it('rate-limits oversized invalid replies before parsing', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const bridge = attachPort(local, { validate, onMessage: vi.fn(), now: () => 0 });
    const pending = bridge.request({ v: 1, id: 'still', t: 'capture.still', payload: {} }, 20_000);
    const invalid = JSON.stringify({
      v: 1,
      id: 'wrong',
      t: 'other',
      replyTo: 'still',
      payload: 'x'.repeat(BRIDGE_MAX_BYTES),
    });
    for (let i = 0; i < 7; i++) peer.postMessage(invalid);
    await vi.waitFor(() => expect(bridge.stats().dropped.rateLimited).toBe(1));
    expect(bridge.stats().dropped.tooLarge).toBe(6);
    bridge.close();
    await expect(pending).rejects.toThrow('closed');
  });

  it('accepts two consecutive three-frame capture batches', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    const bridge = attachPort(local, { validate, onMessage: vi.fn(), now: () => 0 });
    const image = 'x'.repeat(BRIDGE_MAX_BYTES);
    for (let batch = 0; batch < 2; batch++) {
      const responses = Array.from({ length: 3 }, (_, index) => {
        const id = `still-${batch}-${index}`;
        const pending = bridge.request({ v: 1, id, t: 'capture.still', payload: {} });
        peer.postMessage(
          JSON.stringify({ v: 1, id: `frame-${batch}-${index}`, t: 'capture.frame', replyTo: id, payload: { image } }),
        );
        return pending;
      });
      await expect(Promise.all(responses)).resolves.toHaveLength(3);
    }
    expect(bridge.stats().dropped.rateLimited).toBe(0);
    bridge.close();
  });

  it('emits no more than one drop error per second', async () => {
    const [local, peer] = ports();
    opened.push(local, peer);
    let now = 0;
    const bridge = attachPort(local, { validate: () => null, onMessage: vi.fn(), now: () => now });

    peer.postMessage('{}');
    peer.postMessage('{}');
    const first = nextData(peer);
    await vi.waitFor(() => expect(bridge.stats().dropped.invalid).toBe(2));
    expect(JSON.parse((await first) as string)).toMatchObject({ t: 'error', payload: { code: 'dropped' } });
    expect(bridge.stats().sent).toBe(1);

    now += 1000;
    const second = nextData(peer);
    peer.postMessage('{}');
    expect(JSON.parse((await second) as string)).toMatchObject({ t: 'error' });
    expect(bridge.stats().sent).toBe(2);
  });

  it('refills token buckets fractionally without exceeding capacity', () => {
    const bucket = new TokenBucket(2, 2);
    expect([bucket.take(0), bucket.take(0), bucket.take(0)]).toEqual([true, true, false]);
    expect(bucket.take(250)).toBe(false);
    expect(bucket.take(500)).toBe(true);
    expect(bucket.take(10_000)).toBe(true);
    expect(bucket.take(10_000)).toBe(true);
    expect(bucket.take(10_000)).toBe(false);
  });
});
