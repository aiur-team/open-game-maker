import { expect, it, vi } from 'vitest';

import { getDesignRuntime } from '../src/design/routes.js';
import { acquire, branchUrl, ids, jsonHeaders, setup, transaction } from './design-route-fixtures.js';
import { asUser } from './helpers.js';

// The editor has a sentence of its own for each (#4964).
it.each([
  ['refused', 422, 'slot_asset_refused'],
  ['pack-not-set-up', 422, 'slot_asset_pack_not_set_up'],
  ['unavailable', 503, 'slot_asset_unavailable'],
] as const)('saves nothing when a picked asset is %s, and says so', async (answer, status, error) => {
  const { app, deps } = await setup();
  getDesignRuntime(deps).lockSlotAssets = vi.fn(async () => answer);
  const lease = await acquire(app, 'browser-one');
  const track = { id: 't1:music/track@1.0' };
  const response = await app.request(`${branchUrl}/transactions`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      ...transaction(0, lease.body.token, 'browser-one', 2),
      commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: track }],
      patches: [{ op: 'add', path: ['globals', 'floor.music'], value: track }],
      inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
    }),
  });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
  const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, { headers: asUser(ids.creator) });
  expect(await listed.json()).toEqual([]);
});
