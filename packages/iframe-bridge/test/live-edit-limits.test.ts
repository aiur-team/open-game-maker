import { BRIDGE_MAX_BYTES } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { BridgeError } from '../src/errors.js';
import { attachPort, LARGE_SCENE_MAX_CHARS } from '../src/port.js';
import { closePorts, message, ports, validate } from './helpers.js';

it('allows a large live scene update only on an opted-in receiver', async () => {
  const [local, peer] = ports();
  try {
    const gameMessage = vi.fn();
    const host = attachPort(local, { validate, onMessage: vi.fn() });
    const game = attachPort(peer, { validate, onMessage: gameMessage, allowLargeScene: true });
    const scene = { ...message('live-scene'), t: 'scene.apply', payload: 'x'.repeat(BRIDGE_MAX_BYTES) };
    host.send(scene);
    await vi.waitFor(() => expect(gameMessage).toHaveBeenCalledWith(scene));
    game.send(scene);
    await vi.waitFor(() => expect(host.stats().dropped.tooLarge).toBe(1));
    expect(() => host.send({ ...scene, payload: 'x'.repeat(LARGE_SCENE_MAX_CHARS) })).toThrowError(
      new BridgeError('too_large'),
    );
  } finally {
    closePorts(local, peer);
  }
});
