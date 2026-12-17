import { describe, expect, it } from 'vitest';

import { asUser } from './helpers.js';

import { base, ids, jsonHeaders, lease, saveHeaders, setup } from './saves-routes.fixture.js';

describe('save routes', () => {
  it('writes, replays, reports stale heads, and streams an opaque revision', async () => {
    const { app, deps } = await setup();
    expect((await lease(app)).status).toBe(200);
    const payload = new TextEncoder().encode('gzip-json-payload');
    const created = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(42, 0),
      body: payload,
    });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ revision: 1 });

    const otherDevice = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 1, ids.otherDevice),
      body: payload,
    });
    expect(otherDevice.status).toBe(423);
    expect(await otherDevice.json()).toEqual({ heldBy: ids.device });

    const replayed = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(42, 0),
      body: payload,
    });
    expect(await replayed.json()).toEqual({ revision: 1 });
    expect(deps.sqlite.prepare('SELECT COUNT(*) AS count FROM save_revisions').get()).toEqual({ count: 1 });

    const stale = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(43, 0),
      body: payload,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ headRevision: 1 });

    const loaded = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
    expect(loaded.status).toBe(200);
    expect(loaded.headers.get('x-save-revision')).toBe('1');
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(payload);
  });

  it('requires the play lease, enforces the compressed limit, and derives list status', async () => {
    const { app } = await setup();
    const noLease = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1]),
    });
    expect(noLease.status).toBe(423);
    expect(await noLease.json()).toEqual({ heldBy: null });

    await lease(app);
    const tooLarge = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array(513 * 1024),
    });
    expect(tooLarge.status).toBe(413);

    const created = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1, 2, 3]),
    });
    expect(created.status).toBe(200);
    const listed = await app.request(`${base}?schema=4&migratesFrom=3`, { headers: asUser(ids.user) });
    expect(await listed.json()).toEqual({
      slots: [expect.objectContaining({ slotId: 'auto', headRevision: 1, status: 'needs_migration' })],
    });
  });

  it('lists only loadable earlier revisions with build and time and reads the selected revision', async () => {
    const { app } = await setup();
    await lease(app);
    for (const [index, schemaVersion] of [1, 4, 2, 3, 4].entries()) {
      const revision = index + 1;
      const response = await app.request(`${base}/1`, {
        method: 'PUT',
        headers: {
          ...saveHeaders(revision, index),
          'x-save-schema': String(schemaVersion),
          'x-save-build': revision === 5 ? ids.nextBuild : ids.build,
        },
        body: new Uint8Array([revision]),
      });
      expect(response.status).toBe(200);
    }

    const headers = asUser(ids.user);
    const listed = await app.request(`${base}?schema=3&migratesFrom=2`, { headers });
    expect(await listed.json()).toEqual({
      slots: [
        expect.objectContaining({
          slotId: '1',
          headRevision: 5,
          buildId: ids.nextBuild,
          savedAt: expect.any(String),
          status: 'incompatible_after_rollback',
          olderCompatible: [4, 3, 1],
          earlierRevisions: [
            { revision: 4, buildId: ids.build, savedAt: expect.any(String), status: 'ok' },
            { revision: 3, buildId: ids.build, savedAt: expect.any(String), status: 'needs_migration' },
          ],
        }),
      ],
    });

    const withoutMigration = await app.request(`${base}?schema=3`, { headers });
    expect(await withoutMigration.json()).toMatchObject({ slots: [{ earlierRevisions: [{ revision: 4 }] }] });

    const earlier = await app.request(`${base}/1?revision=3`, { headers });
    expect(earlier.status).toBe(200);
    expect(earlier.headers.get('x-save-revision')).toBe('3');
    expect(new Uint8Array(await earlier.arrayBuffer())).toEqual(new Uint8Array([3]));
  });

  it('rejects integer headers outside the safe JavaScript range', async () => {
    const { app } = await setup();
    await lease(app);
    const response = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: { ...saveHeaders(1, 0), 'idempotency-key': `${ids.device}:9007199254740992` },
      body: new Uint8Array([1, 2, 3]),
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: 'invalid_save',
      details: { header: 'idempotency-key' },
    });
  });

  it('requires explicit lease takeover and returns the previous holder', async () => {
    const { app } = await setup();
    expect((await lease(app)).status).toBe(200);
    const heartbeat = await app.request(`${base}/lease/heartbeat`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ deviceId: ids.device, tabId: ids.tab }),
    });
    expect(heartbeat.status).toBe(200);
    const held = await lease(app, ids.otherDevice);
    expect(held.status).toBe(409);
    expect(await held.json()).toEqual({ heldBy: ids.device });
    const takeover = await lease(app, ids.otherDevice, true);
    expect(takeover.status).toBe(200);
    expect(await takeover.json()).toEqual({ expiresAt: expect.any(String), previousHolder: ids.device });
    const staleWrite = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1, 2, 3]),
    });
    expect(staleWrite.status).toBe(423);
    expect(await staleWrite.json()).toEqual({ heldBy: ids.otherDevice });
    const staleHeartbeat = await app.request(`${base}/lease/heartbeat`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ deviceId: ids.device, tabId: ids.tab }),
    });
    expect(staleHeartbeat.status).toBe(423);
    expect(await staleHeartbeat.json()).toEqual({ heldBy: ids.otherDevice });
  });

  it('keeps the pre-#281 /saves/:gameId path as an alias of the game-scoped saves', async () => {
    const { app } = await setup();
    const legacy = `/api/v1/saves/${ids.game}`;
    expect(base).toBe(`/api/v1/games/${ids.game}/saves`);
    expect((await lease(app)).status).toBe(200);
    const payload = new Uint8Array([7, 8, 9]);
    const written = await app.request(`${legacy}/1`, { method: 'PUT', headers: saveHeaders(1, 0), body: payload });
    expect(written.status).toBe(200);

    const loaded = await app.request(`${base}/1`, { headers: asUser(ids.user) });
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(payload);
    const listed = await app.request(`${legacy}?schema=3`, { headers: asUser(ids.user) });
    expect(await listed.json()).toEqual({ slots: [expect.objectContaining({ slotId: '1', headRevision: 1 })] });
  });
});
