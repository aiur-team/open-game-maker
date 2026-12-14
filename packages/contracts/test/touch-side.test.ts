import { expect, it } from 'vitest';
import { hostToGameSchema } from '../src/bridge.js';

it('accepts known touch sides and rejects an invalid one in settings', () => {
  const message = {
    v: 1,
    id: 'settings-1',
    t: 'settings',
    payload: { mute: false, volume: 1, textScale: 1, reduceMotion: false, touchSide: 'left' },
  };
  expect(hostToGameSchema.safeParse(message).success).toBe(true);
  expect(hostToGameSchema.safeParse({ ...message, payload: { ...message.payload, touchSide: 'middle' } }).success).toBe(
    false,
  );
});
