import { expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';
import { emittedValidator } from './json-schema.js';

const bridgeJson = emittedValidator('bridge.v1');

it('lets a game name the text it asks for in one short heading', () => {
  const request = (title: unknown) => ({
    v: 1,
    id: 'text-1',
    t: 'host.textEntry.open',
    payload: { kind: 'name', maxLength: 10, title },
  });
  for (const [title, valid] of [
    ["Your ship's name", true],
    ['a'.repeat(61), false],
    ['', false],
    [7, false],
  ] as const) {
    expect(gameToHostSchema.safeParse(request(title)).success).toBe(valid);
    expect(bridgeJson(request(title))).toBe(valid);
  }
});
