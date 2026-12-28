import { expect, it } from 'vitest';

import { harness, ready } from './bridge.fixture.js';

/* OGM #4302: the app asks the player about a save the game refused, but not about a restore that never answered. */

it('marks a save the game refused, so the app can tell it from a lost line', async () => {
  const failure = { code: 'save_restore_failed', message: 'TypeError: restored is null' };
  const { bridge, inbound } = harness(() => 'owner', {}, false, undefined, {
    v: 1,
    id: 'failure',
    t: 'error',
    payload: failure,
  });
  inbound(ready());
  await bridge.whenReady;
  await expect(bridge.restoreSave({ saveSchemaVersion: 1, data: null })).rejects.toMatchObject({
    code: 'save_restore_failed',
    message: failure.message,
  });
  bridge.close();
});
