import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { validGrant } from '../src/artifacts/grants.js';
import { artifactEpoch, issueSessionGrant, SESSION_GRANT_WINDOW_MS } from '../src/artifacts/session-grants.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

// #1902: a session-bound /d/ grant is the only credential an opaque game frame sends, so it must not outlive a window.
const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const windowStart = Date.parse('2026-12-10T06:00:00.000Z');

function owner() {
  const { deps, source } = setup();
  deps.config.allowLegacyFrameAssets = true;
  insertBuild(deps, source, { id: buildId });
  deps.db
    .insert(schema.user)
    .values({
      id: ids.user,
      email: 'owner@example.test',
      name: 'Owner',
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  deps.db
    .insert(schema.session)
    .values({
      id: 'session-one',
      userId: ids.user,
      token: 'session-token',
      expiresAt: new Date(windowStart + 7 * 24 * 3_600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  deps.registry.principalResolvers = [
    async (c) =>
      c.req.header('authorization') === 'Bearer session-token'
        ? { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' }
        : null,
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const authorize = async (grant: string) =>
    (await (
      await app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, buildId, grant }),
      })
    ).json()) as { allowed: boolean };
  return { deps, authorize };
}

describe('session grant expiry', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps one URL within a window and serves an open game for a full window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(windowStart + 1);
    const { deps, authorize } = owner();
    const grant = issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner');
    vi.setSystemTime(windowStart + SESSION_GRANT_WINDOW_MS - 1);
    expect(issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner')).toBe(grant);
    vi.setSystemTime(windowStart + 2 * SESSION_GRANT_WINDOW_MS - 1);
    expect(await validGrant(deps, grant, ids.game, buildId)).toBe(true);
    expect(await authorize(grant)).toEqual({ allowed: true, cacheable: true });
    expect(issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner')).not.toBe(grant);
  });

  it('denies a grant once its window has passed, though the session is still signed in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(windowStart);
    const { deps, authorize } = owner();
    const grant = issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner');
    vi.setSystemTime(windowStart + 2 * SESSION_GRANT_WINDOW_MS);
    expect(await validGrant(deps, grant, ids.game, buildId)).toBe(false);
    expect(await authorize(grant)).toEqual({ allowed: false });
  });

  it('denies a session grant sealed without an expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(windowStart + 1);
    const { deps, authorize } = owner();
    const liveGrant = issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner');
    expect(await validGrant(deps, liveGrant, ids.game, buildId)).toBe(true);
    // The pre-#1902 payload shape, sealed with the real key: such a URL was valid for the session's whole life.
    const payload = JSON.stringify({
      session: 'session-one',
      user: ids.user,
      game: ids.game,
      build: buildId,
      kind: 'owner',
      userEpoch: artifactEpoch(deps.db, 'user', ids.user),
      gameEpoch: artifactEpoch(deps.db, 'game', ids.game),
    });
    const key = createHash('sha256').update('artifact-session-grant-v1:').update(deps.config.jobTokenSecret).digest();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
    const legacy = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
    expect(await validGrant(deps, legacy, ids.game, buildId)).toBe(false);
    expect(await authorize(legacy)).toEqual({ allowed: false });
  });

  it('denies a live grant after sign-out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(windowStart + 1);
    const { deps, authorize } = owner();
    const grant = issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner');
    expect(await authorize(grant)).toEqual({ allowed: true, cacheable: true });
    deps.db.delete(schema.session).where(eq(schema.session.id, 'session-one')).run();
    expect(await authorize(grant)).toEqual({ allowed: false });
  });
});
