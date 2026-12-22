import { expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';
import { emittedValidator } from './json-schema.js';

const bridgeJson = emittedValidator('bridge.v1');

it.each([
  ["Your ship's name", true],
  ['a'.repeat(61), false],
  ['', false],
  [7, false],
])(
  'lets a game name the text it asks for in one short heading, and never loses the request over it: %s',
  (title, fits) => {
    const payload = { kind: 'name', maxLength: 10, title };
    const request = { v: 1, id: 'text-1', t: 'host.textEntry.open', payload };
    expect(gameToHostSchema.parse(request)).toMatchObject({
      payload: { kind: 'name', maxLength: 10, title: fits ? title : undefined },
    });
    expect(bridgeJson(request)).toBe(fits);
  },
);
