import { readFile, writeFile } from 'node:fs/promises';
import { watch, type WatchState } from '../../../scripts/assets/version-watch/watch.js';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import type { Principal } from '@ogm/contracts';
import { expect, it } from 'vitest';
import { INTERNAL_TOKEN, makeApp } from './helpers.js';
import { listNotifications } from '../src/notify/store.js';

const owner = {
  kind: 'user',
  userId: 'u_85400000-0000-4000-8000-000000000001',
  displayName: 'Owner',
  platformRole: 'none',
  capability: 'creator',
} as const satisfies Principal;
const other = { ...owner, userId: 'u_85400000-0000-4000-8000-000000000003' } as const satisfies Principal;

it('delivers one owner notification per pack version and restricts the screenshot', async () => {
  const { app, deps } = await makeApp();
  deps.config.instanceOwnerId = owner.userId;
  const key = 'test-watcher-key-0123456789abcdef';
  deps.config.assetWatchToken = key;
  deps.registry.principalResolvers.push(async (c) =>
    c.req.header('x-test-user') === 'owner' ? owner : c.req.header('x-test-user') === 'other' ? other : null,
  );
  const payload = {
    packId: 'kaykit-complete',
    title: 'KayKit',
    oldVersion: '7',
    newVersion: '8',
    text: 'New models',
    url: 'https://kaylousberg.itch.io/kaykit-complete',
    screenshot: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  };
  const request = () =>
    app.request('/internal/asset-updates', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${INTERNAL_TOKEN}`,
        'x-ogm-service': 'asset-watch',
        'x-ogm-asset-watch-key': key,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  const first = await request();
  expect(first.status).toBe(201);
  const { id } = (await first.json()) as { id: string };
  expect((await request()).status).toBe(200);
  const equivalent = await app.request('/internal/asset-updates', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${INTERNAL_TOKEN}`,
      'x-ogm-service': 'asset-watch',
      'x-ogm-asset-watch-key': key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ...payload, newVersion: '8.0.0' }),
  });
  expect(equivalent.status).toBe(200);
  expect(listNotifications(deps.sqlite, owner.userId, {})).toHaveLength(1);
  expect(
    (await app.request(`/api/v1/asset-updates/${id}/screenshot`, { headers: { 'x-test-user': 'other' } })).status,
  ).toBe(403);
  const image = await app.request(`/api/v1/asset-updates/${id}/screenshot`, { headers: { 'x-test-user': 'owner' } });
  expect(image.status).toBe(200);
  expect(image.headers.get('content-type')).toBe('image/png');
  const returned = Buffer.from(await image.arrayBuffer());
  expect(returned).toEqual(Buffer.from(payload.screenshot, 'base64'));
  const decoded = await sharp(returned).raw().toBuffer({ resolveWithObject: true });
  expect(decoded.info).toMatchObject({ width: 1, height: 1 });
  const untrusted = await app.request('/internal/asset-updates', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${INTERNAL_TOKEN}`,
      'x-ogm-service': 'intake',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  expect(untrusted.status).toBe(403);
  const forged = await app.request('/internal/asset-updates', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${INTERNAL_TOKEN}`,
      'x-ogm-service': 'asset-watch',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  expect(forged.status).toBe(403);
  const unsafeUrl = await app.request('/internal/asset-updates', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${INTERNAL_TOKEN}`,
      'x-ogm-service': 'asset-watch',
      'x-ogm-asset-watch-key': key,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ...payload, url: 'https://itch.io.example.test/' }),
  });
  expect(unsafeUrl.status).toBe(400);

  // A crash after API acceptance but before local state persistence must not duplicate the notice.
  const statePath = join(dirname(deps.config.vapidKeyFile), 'asset-watch-state-test.json');
  const pack = {
    id: 'kenney-all-in-1',
    title: 'Kenney',
    folder: 'bundle',
    ownedVersion: '3.7.0',
    store: 'itch',
    productUrl: 'https://kenney.itch.io/kenney-game-assets',
  };
  let failSave = true;
  const depsForWatch = {
    supports: () => true,
    check: async () => ({ version: '3.8', updated: null, text: 'New assets' }),
    notify: async () => {
      const response = await app.request('/internal/asset-updates', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${INTERNAL_TOKEN}`,
          'x-ogm-service': 'asset-watch',
          'x-ogm-asset-watch-key': key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          ...payload,
          packId: pack.id,
          title: pack.title,
          oldVersion: pack.ownedVersion,
          newVersion: '3.8',
          url: pack.productUrl,
        }),
      });
      if (!response.ok) throw new Error('delivery failed');
    },
    save: async (state: WatchState) => {
      if (failSave) {
        failSave = false;
        throw new Error('simulated crash');
      }
      await writeFile(statePath, JSON.stringify(state));
    },
    report: () => {},
    delay: async () => {},
  };
  expect(await watch([pack], {}, depsForWatch)).toBe(false);
  expect(await watch([pack], {}, depsForWatch)).toBe(true);
  const restored = JSON.parse(await readFile(statePath, 'utf8')) as WatchState;
  expect(await watch([pack], restored, depsForWatch)).toBe(true);
  expect(listNotifications(deps.sqlite, owner.userId, {})).toHaveLength(2);
});
