import { describe, expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { insertChatRow } from '../src/build-chat/store.js';

describe('GET /blobs/sha256/:hex', () => {
  it('does not let a signature grant access to an unassociated blob', async () => {
    const { app, deps } = await makeApp();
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
    const ref = await deps.blobStore.put(new TextEncoder().encode('blob bytes'), 'text/plain');
    const { url } = await deps.blobStore.signedGet(ref.hash, new Date(Date.now() + 60_000));
    const { pathname, search } = new URL(url);

    const anonymous = await app.request(`${pathname}${search}`);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('cache-control')).toBe('private, no-store');
    const forbidden = await app.request(`${pathname}${search}`, {
      headers: { ...asUser('reader'), cookie: 'session=test' },
    });
    expect(forbidden.status).toBe(404);
    expect(forbidden.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('review media through the app origin', () => {
  it('does not let old signed review URLs grant access through the proxy', async () => {
    const { app, deps } = await makeApp();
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
    const ref = await deps.blobStore.put(new TextEncoder().encode('review media'), 'image/png');
    const url = new URL(`/api/v1/blobs/sha256/${ref.hash.slice(7)}`, deps.config.appOrigin);
    url.search = new URL((await deps.blobStore.signedGet(ref.hash, new Date(Date.now() + 60_000))).url).search;
    expect(url.origin).toBe(deps.config.appOrigin);
    expect(url.pathname).toMatch(/^\/api\/v1\/blobs\/sha256\//);
    expect((await app.request(`${url.pathname}${url.search}`)).status).toBe(401);
    expect(
      (await app.request(`${url.pathname}${url.search}`, { headers: { ...asUser('reader'), cookie: 'session=test' } }))
        .status,
    ).toBe(404);
    expect((await app.request(url.pathname, { headers: { ...asUser('reader'), cookie: 'session=test' } })).status).toBe(
      404,
    );
  });
});

it('checks current job ownership for an unsigned chat blob', async () => {
  const { app, deps } = await makeApp();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'owner',
      displayName: 'Owner',
      email: 'owner@example.test',
      capability: 'creator',
      platformRole: 'none',
    },
    {
      kind: 'user',
      userId: 'other',
      displayName: 'Other',
      email: 'other@example.test',
      capability: 'creator',
      platformRole: 'none',
    },
  ]);
  const job = {
    jobId: 'job',
    gameId: 'draft',
    ownerId: 'owner',
    kind: 'scope' as const,
    state: 'running' as const,
    aiur: null,
  };
  deps.registry.chatJobs = { get: async (id) => (id === job.jobId ? job : null), active: async () => [] };
  const ref = await deps.blobStore.put(new TextEncoder().encode('private chat'), 'text/plain');
  insertChatRow(deps.sqlite, {
    jobId: job.jobId,
    actor: 'creator',
    kind: 'image',
    media: { hash: ref.hash, width: 1, height: 1 },
  });
  const path = `/blobs/sha256/${ref.hash.slice(7)}`;
  expect((await app.request(path)).status).toBe(401);
  expect(
    (await app.request(path, { headers: { ...asUser('owner'), authorization: 'Bearer session-token' } })).status,
  ).toBe(401);
  const response = await app.request(path, { headers: { ...asUser('owner'), cookie: 'session=test' } });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(await response.text()).toBe('private chat');
  expect((await app.request(path, { headers: { ...asUser('other'), cookie: 'session=test' } })).status).not.toBe(200);
  const signed = new URL((await deps.blobStore.signedGet(ref.hash, new Date(Date.now() + 60_000))).url);
  expect(
    (await app.request(`${path}${signed.search}`, { headers: { ...asUser('other'), cookie: 'session=test' } })).status,
  ).not.toBe(200);
  const old = await app.request(`/api/v1${path}${signed.search}`, {
    headers: { ...asUser('owner'), cookie: 'session=test' },
  });
  expect(old.status).toBe(302);
  expect(old.headers.get('location')).toBe(path);
  deps.registry.chatJobs = { get: async () => null, active: async () => [] };
  expect((await app.request(path, { headers: { ...asUser('owner'), cookie: 'session=test' } })).status).not.toBe(200);
});
