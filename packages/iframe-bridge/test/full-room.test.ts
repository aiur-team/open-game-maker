import { LIMITS_V2 } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { attachPort } from '../src/port.js';
import { closePorts, message, ports, validate } from './helpers.js';

/* open-games #1528: four players' moves went over the limit, and the repairs that followed closed a player's game. */
it('carries a second of play from everyone else in a full room, beside the ordinary messages', async () => {
  const [local, peer] = ports();
  const onMessage = vi.fn();
  const bridge = attachPort(local, { validate, onMessage, now: () => 0 });
  const others = LIMITS_V2.maxPlayersCeiling - 1;
  const sent = 120 + others * (LIMITS_V2.inputsPerSec + LIMITS_V2.statePerSec);

  for (let i = 0; i < sent; i += 1) peer.postMessage(JSON.stringify(message(`m${i}`)));
  await vi.waitFor(() => expect(onMessage).toHaveBeenCalledTimes(sent));
  expect(bridge.stats().dropped.rateLimited).toBe(0);
  closePorts(local, peer);
});
