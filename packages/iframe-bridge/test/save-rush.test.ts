import { BRIDGE_MAX_MSGS_PER_S } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { attachPort } from '../src/port.js';
import { closePorts, message, ports, validate } from './helpers.js';

const opened: MessagePort[] = [];
afterEach(() => closePorts(...opened.splice(0)));

/* #3861: the game takes a save as written once it is posted, so the app must not throw it away in a rush. */
it('takes a few saves over the limit, and no more', async () => {
  const [local, peer] = ports();
  opened.push(local, peer);
  const onMessage = vi.fn();
  const bridge = attachPort(local, { validate, onMessage, now: () => 0 });
  for (let i = 0; i < BRIDGE_MAX_MSGS_PER_S; i += 1) peer.postMessage(JSON.stringify(message(`m${i}`)));
  for (let i = 0; i < 6; i += 1) peer.postMessage(JSON.stringify({ ...message(`save${i}`), t: 'save.write' }));
  /* Naming a save inside an ordinary message does not get it through. */
  peer.postMessage(JSON.stringify({ ...message('other'), payload: { t: 'save.write' } }));

  await vi.waitFor(() => expect(bridge.stats().dropped.rateLimited).toBe(3));
  const over = onMessage.mock.calls.slice(BRIDGE_MAX_MSGS_PER_S).map(([{ id }]) => id);
  expect(over).toEqual(['save0', 'save1', 'save2', 'save3']);
});
