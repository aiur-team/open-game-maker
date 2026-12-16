import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { blobRoutes } from '../src/blobs/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

it('allows only the approved app to embed authorized direct API blobs in an isolated document', async () => {
  const deps = makeDeps();
  const appOrigin = 'https://app.example.test';
  const apiOrigin = 'https://api.example.test';
  deps.config.appOrigin = appOrigin;
  deps.config.publicApiOrigin = apiOrigin;
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'reader',
      displayName: 'Reader',
      email: 'reader@example.test',
      capability: 'creator',
      platformRole: 'none',
    },
  ]);
  const image = await deps.blobStore.put(new TextEncoder().encode('test image'), 'image/png');
  const app = createApp(deps).route(
    '/blobs',
    blobRoutes(async (hash) => hash === image.hash),
  );
  const url = `${apiOrigin}/blobs/sha256/${image.hash.slice(7)}`;
  const session = { ...asUser('reader'), cookie: 'session=test' };
  const fetchMetadata = { 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'image' };

  const approved = await app.request(url, { headers: { ...session, ...fetchMetadata, referer: `${appOrigin}/` } });
  expect(approved.status).toBe(200);
  expect(approved.headers.get('cross-origin-resource-policy')).toBe('same-site');
  const vary = approved.headers.get('vary')?.toLowerCase().split(/,\s*/u);
  expect(vary).toEqual(
    expect.arrayContaining(['origin', 'referer', 'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-dest']),
  );
  await approved.body?.cancel();

  for (const headers of [
    { ...fetchMetadata, referer: 'https://other.example.test/' },
    { ...fetchMetadata, referer: `${appOrigin}/`, 'sec-fetch-dest': 'script' },
    { ...fetchMetadata, referer: `${appOrigin}/`, 'sec-fetch-dest': 'audio' },
  ]) {
    const blockedByBrowser = await app.request(url, { headers: { ...session, ...headers } });
    expect(blockedByBrowser.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    await blockedByBrowser.body?.cancel();
  }

  const anonymous = await app.request(url, { headers: { ...fetchMetadata, referer: `${appOrigin}/` } });
  expect(anonymous.status).toBe(401);
  expect(anonymous.headers.get('cross-origin-resource-policy')).toBeNull();
});
