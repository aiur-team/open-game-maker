import { expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';

it('accepts a game-frame touch modality without accepting unrelated kinds', () => {
  const message = { v: 1, id: 'touch', t: 'input.modality', payload: { kind: 'touch' } };
  expect(gameToHostSchema.safeParse(message).success).toBe(true);
  expect(gameToHostSchema.safeParse({ ...message, payload: { kind: 'other' } }).success).toBe(true);
  expect(gameToHostSchema.safeParse({ ...message, payload: { kind: 'mouse' } }).success).toBe(false);
});
