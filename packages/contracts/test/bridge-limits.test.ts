import { expect, it } from 'vitest';

import { BRIDGE_MAX_MSGS_PER_S } from '../src/bridge.js';

/* The app and the game each compile this number in, so nothing a game sends or declares can raise what the app takes. */
it('limits a second of messages to one fixed number', () => {
  expect(BRIDGE_MAX_MSGS_PER_S).toBe(827);
});
