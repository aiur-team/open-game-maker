import { createHash } from 'node:crypto';

import { PairClaimResponseSchema, PairTokenResponseSchema, type PairClaimRequest } from '@ogm/contracts/devices';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mintClaimToken, pairSecret, verifyClaimToken } from '../src/devices/pairing.js';
import { findDevice, gameIdsForUser } from '../src/devices/store.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'test-device-owner',
  displayName: 'Test owner',
  email: 'device-owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const other: TestUser = {
  kind: 'user',
  userId: 'test-device-other',
  displayName: 'Test other',
  email: 'device-other@example.test',
  platformRole: 'none',
  capability: 'player',
};
const stamp = '2026-12-12T12:00:00.000Z';
const time = Date.parse(stamp);
const hour = 60 * 60_000;
const gameIds = ['game-for-device'];
const device = {
  deviceId: 'dev_01JF0000000000000000000000',
  publicKey: Buffer.alloc(32, 3).toString('base64url'),
  name: 'Test handheld',
  kind: 'miyoo',
  runtime: '0.3.0',
} as const;
const secondDevice = {
  ...device,
  deviceId: 'dev_01JF0000000000000000000001',
  publicKey: Buffer.alloc(32, 4).toString('base64url'),
};

afterEach(() => vi.useRealTimers());

function clock(now: number): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
}

async function fixture() {
  const deps = makeDeps();
  seedAccounts(deps, [owner, other]);
  installUsers(deps, [owner, other]);
  deps.db
    .insert(schema.games)
    .values([
      {
        id: gameIds[0]!,
        ownerId: owner.userId,
        title: 'Fixture game',
        visibility: 'listed',
        releaseState: 'released',
        repoVisibility: 'private',
        createdAt: stamp,
      },
      {
        id: 'private-device-game',
        ownerId: other.userId,
        title: 'Private fixture game',
        visibility: 'private',
        releaseState: 'released',
        repoVisibility: 'private',
        createdAt: stamp,
      },
    ])
    .run();
  const { app } = await makeApp(deps);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    deps,
    app,
    mint: (games = gameIds) => post('/devices/pair-tokens', { gameIds: games }, asUser(owner.userId)),
    claim: (body: PairClaimRequest, ip = '192.0.2.12', headers: Record<string, string> = {}) =>
      post('/devices/pair/claim', body, { ...headers, 'x-forwarded-for': ip }),
    me: (token: string) => app.request('/api/v1/devices/me', { headers: { authorization: `Bearer ${token}` } }),
  };
}

async function expectError(response: Response, status: number, error: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
}

async function claimed(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return PairClaimResponseSchema.parse(await response.json());
}

describe('one-use device pairing routes', () => {
  it('keeps the paired account name well-formed when a character crosses the display limit', async () => {
    const { deps, claim } = await fixture();
    clock(time);
    const prefix = 'A'.repeat(37) + '🎮';
    deps.db
      .update(schema.user)
      .set({ name: `${prefix}🎉 Player` })
      .where(eq(schema.user.id, owner.userId))
      .run();

    const { claimToken, pairJson } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    const { displayName } = await claimed(await claim({ claimToken, ...device }));
    expect({ account: pairJson.account, displayName }).toEqual({ account: prefix, displayName: prefix });
  });

  it('mints only for permitted games and reads the scoped device principal without exposing stored hashes', async () => {
    const { app, deps, mint, claim, me } = await fixture();
    clock(time);
    await expectError(await mint(['private-device-game']), 403, 'forbidden');
    expect(gameIdsForUser(deps.db, owner.userId)).toEqual([]);

    const response = await mint();
    expect(response.status).toBe(200);
    const minted = PairTokenResponseSchema.parse(await response.json());
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(minted.expiresAt).toBe(new Date(time + 30 * 24 * hour).toISOString());
    expect(gameIdsForUser(deps.db, owner.userId)).toEqual(gameIds);
    const key = pairSecret(deps.config.jobTokenSecret);
    expect(verifyClaimToken(minted.claimToken, key, time)?.claims.games).toEqual(gameIds);

    const { deviceToken, apiBase } = await claimed(await claim({ claimToken: minted.claimToken, ...device }));
    expect(apiBase).toBe('https://api.example.test:8443/api/v1');
    expect(deviceToken).toMatch(/^ogd1\.dev_[A-Z0-9]{26}\.[A-Za-z0-9_-]{43}$/u);
    const row = findDevice(deps.db, device.deviceId);
    expect(row?.tokenHash).toBe(createHash('sha256').update(deviceToken).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(deviceToken);
    expect(await (await me(deviceToken)).json()).toEqual({
      deviceId: device.deviceId,
      name: device.name,
      userId: owner.userId,
      displayName: owner.displayName,
    });
    await expectError(
      await app.request('/api/v1/me/devices', { headers: { authorization: `Bearer ${deviceToken}` } }),
      403,
      'forbidden',
    );
    await expectError(await app.request('/api/v1/devices/me', { headers: asUser(owner.userId) }), 403, 'forbidden');
    expect(JSON.stringify(deps.lines)).not.toContain(deviceToken);
    expect(JSON.stringify(deps.lines)).not.toContain(minted.claimToken);
  });

  it('consumes once across competing devices and rotates only the original device for ten minutes', async () => {
    const { deps, claim, me } = await fixture();
    clock(time);
    const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    const results = await Promise.all([claim({ claimToken, ...device }), claim({ claimToken, ...secondDevice })]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const first = await claimed(results.find(({ ok }) => ok)!);
    await expectError(
      results.find(({ ok }) => !ok)!,
      409,
      'claim_token_used',
    );
    const winner = first.deviceId === device.deviceId ? device : secondDevice;

    vi.setSystemTime(time + 2 * 60_000);
    const retry = await claimed(await claim({ claimToken, ...winner }));
    expect(retry.deviceToken).not.toBe(first.deviceToken);
    await expectError(await me(first.deviceToken), 401, 'unauthenticated');
    expect((await me(retry.deviceToken)).status).toBe(200);

    vi.setSystemTime(time + 11 * 60_000);
    await expectError(await claim({ claimToken, ...winner }), 409, 'claim_token_used');
  });

  it('rolls back the device when the pairing row cannot be consumed', async () => {
    const { deps, claim } = await fixture();
    clock(time);
    const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    deps.sqlite.exec(`
      CREATE TEMP TRIGGER reject_test_consume BEFORE UPDATE OF consumed_at ON device_pairings
      BEGIN
        SELECT RAISE(ABORT, 'test claim write failure');
      END;
    `);
    await expectError(await claim({ claimToken, ...device }), 500, 'internal');
    expect(findDevice(deps.db, device.deviceId)).toBeUndefined();
    expect(deps.db.select().from(schema.devicePairings).get()?.consumedAt).toBeNull();

    deps.sqlite.exec('DROP TRIGGER reject_test_consume');
    await claimed(await claim({ claimToken, ...device }));
  });

  it('binds optional file grants and prevents a past pairing from replacing the current credential', async () => {
    const { deps, mint, claim, me } = await fixture();
    clock(time);
    const { deviceId, publicKey } = device;
    await expectError(await mint([]), 400, 'invalid_request');
    expect(() => mintClaimToken(deps, { userId: owner.userId, gameIds: [] })).toThrow();

    const bound = mintClaimToken(deps, { userId: owner.userId, gameIds: [], device: { deviceId, publicKey } });
    await expectError(await claim({ claimToken: bound.claimToken, ...secondDevice }), 409, 'claim_token_bound');
    const first = await claimed(await claim({ claimToken: bound.claimToken, ...device }));
    expect(findDevice(deps.db, deviceId)?.pairedVia).toBe('file');
    expect(gameIdsForUser(deps.db, owner.userId)).toEqual([]);
    vi.setSystemTime(time + 60_000);
    const next = mintClaimToken(deps, { userId: owner.userId, gameIds });
    const current = await claimed(await claim({ claimToken: next.claimToken, ...device }));
    await expectError(await claim({ claimToken: bound.claimToken, ...device }), 409, 'claim_token_used');
    expect((await me(current.deviceToken)).status).toBe(200);
    await expectError(await me(first.deviceToken), 401, 'unauthenticated');
  });

  it('lists and renames only the owner’s active devices, throttles last seen, and prevents reactivation after revocation', async () => {
    const { app, deps, claim, me } = await fixture();
    clock(time);
    const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    const { deviceToken } = await claimed(await claim({ claimToken, ...device }));
    const target = `/api/v1/me/devices/${device.deviceId}`;
    const rename = (userId: string) =>
      app.request(target, {
        method: 'PATCH',
        headers: { ...asUser(userId), 'content-type': 'application/json' },
        body: JSON.stringify({ name: '  Travel handheld  ' }),
      });
    await expectError(await rename(other.userId), 404, 'device_not_found');
    expect(await (await rename(owner.userId)).json()).toMatchObject({ name: 'Travel handheld' });
    expect(await (await app.request('/api/v1/me/devices', { headers: asUser(other.userId) })).json()).toEqual({
      devices: [],
    });
    vi.setSystemTime(time + 60_000);
    await me(deviceToken);
    expect(findDevice(deps.db, device.deviceId)?.lastSeenAt).toBe(stamp);
    vi.setSystemTime(time + 5 * 60_000);
    await me(deviceToken);
    expect(await (await app.request('/api/v1/me/devices', { headers: asUser(owner.userId) })).json()).toEqual({
      devices: [
        {
          deviceId: device.deviceId,
          name: 'Travel handheld',
          kind: 'miyoo',
          runtime: device.runtime,
          pairedVia: 'bundle',
          createdAt: stamp,
          lastSeenAt: new Date(time + 5 * 60_000).toISOString(),
        },
      ],
    });

    await expectError(
      await app.request(target, { method: 'DELETE', headers: asUser(other.userId) }),
      404,
      'device_not_found',
    );
    expect((await app.request(target, { method: 'DELETE', headers: asUser(owner.userId) })).status).toBe(204);
    await expectError(await me(deviceToken), 401, 'unauthenticated');
    await expectError(await claim({ claimToken, ...device }), 409, 'claim_token_used');
    expect(findDevice(deps.db, device.deviceId)).toMatchObject({ tokenHash: null, pairingId: null });
    expect(await (await app.request('/api/v1/me/devices', { headers: asUser(owner.userId) })).json()).toEqual({
      devices: [],
    });
  });

  it('allows the owner to retry removal without changing when the device was revoked', async () => {
    const { app, deps, claim } = await fixture();
    clock(time);
    const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    await claimed(await claim({ claimToken, ...device }));
    const remove = (userId: string) =>
      app.request(`/api/v1/me/devices/${device.deviceId}`, { method: 'DELETE', headers: asUser(userId) });

    expect((await remove(owner.userId)).status).toBe(204);
    vi.setSystemTime(time + 60_000);
    await expectError(await remove(other.userId), 404, 'device_not_found');
    expect((await remove(owner.userId)).status).toBe(204);
    expect(findDevice(deps.db, device.deviceId)?.revokedAt).toBe(stamp);
  });

  it('clears profile account mappings only when a revoked device changes owners', async () => {
    const { app, deps, claim } = await fixture();
    clock(time);
    const pair = async (userId: string) => {
      const { claimToken } = mintClaimToken(deps, { userId, gameIds });
      return claimed(await claim({ claimToken, ...device }));
    };
    const revoke = () =>
      app.request(`/api/v1/me/devices/${device.deviceId}`, { method: 'DELETE', headers: asUser(owner.userId) });

    await pair(owner.userId);
    const profile = {
      deviceId: device.deviceId,
      profileId: 'prf_01JF0000000000000000000000',
      name: 'Test profile',
      color: '#4ea1ff',
      createdAt: stamp,
      userId: owner.userId,
    };
    deps.db.insert(schema.deviceProfiles).values(profile).run();
    const readProfile = () =>
      deps.db.select().from(schema.deviceProfiles).where(eq(schema.deviceProfiles.deviceId, device.deviceId)).get();

    expect((await revoke()).status).toBe(204);
    await pair(owner.userId);
    expect(readProfile()).toEqual(profile);

    expect((await revoke()).status).toBe(204);
    expect(await pair(other.userId)).toMatchObject({ userId: other.userId });
    expect(readProfile()).toEqual({ ...profile, userId: null });
  });

  it('refuses expired and unauthentic claims, invalid public keys, and accounts that lost access', async () => {
    const { deps, claim, me } = await fixture();
    clock(time);
    const expired = mintClaimToken(deps, { userId: owner.userId, gameIds, ttlDays: 1 }, time - 2 * 24 * hour);
    await expectError(await claim({ claimToken: expired.claimToken, ...device }), 410, 'claim_token_expired');
    await expectError(
      await claim({ claimToken: expired.claimToken, ...device, publicKey: 'invalid-key' }),
      410,
      'claim_token_expired',
    );
    const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds });
    const [prefix, payload, mac] = claimToken.split('.');
    const tampered = `${prefix}.${payload}.${mac![0] === 'A' ? 'B' : 'A'}${mac!.slice(1)}`;
    await expectError(await claim({ claimToken: tampered, ...device }), 401, 'claim_token_invalid');
    await expectError(
      await claim({ claimToken: tampered, ...device, publicKey: 'invalid-key' }),
      401,
      'claim_token_invalid',
    );
    await expectError(
      await claim({ claimToken, ...device, publicKey: device.publicKey.slice(1) }),
      422,
      'invalid_public_key',
    );

    const { deviceToken } = await claimed(await claim({ claimToken, ...device }));
    const otherToken = mintClaimToken(deps, { userId: other.userId, gameIds });
    await expectError(await claim({ claimToken: otherToken.claimToken, ...device }), 409, 'device_paired_elsewhere');
    await expectError(
      await claim({ claimToken: otherToken.claimToken, ...device, deviceId: secondDevice.deviceId }),
      409,
      'device_key_in_use',
    );
    const later = mintClaimToken(deps, { userId: owner.userId, gameIds });
    deps.db.delete(schema.allowedUsers).where(eq(schema.allowedUsers.email, owner.email)).run();
    await expectError(await me(deviceToken), 401, 'unauthenticated');
    await expectError(await claim({ claimToken: later.claimToken, ...secondDevice }), 401, 'claim_token_invalid');
  });

  it('rate limits claim attempts per client before verifying bearer data', async () => {
    const { claim } = await fixture();
    const request = { claimToken: 'invalid-test-claim', ...device };
    const proxyHeaders = { 'x-nf-client-connection-ip': '198.51.100.10' };
    for (let index = 0; index < 10; index += 1) {
      await expectError(await claim(request, '192.0.2.12', proxyHeaders), 401, 'claim_token_invalid');
    }
    await expectError(await claim(request, '192.0.2.12', proxyHeaders), 429, 'rate_limited');
    await expectError(await claim(request, '192.0.2.13', proxyHeaders), 401, 'claim_token_invalid');
  });
});
