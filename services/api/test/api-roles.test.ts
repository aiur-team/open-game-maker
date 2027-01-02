import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { apiEnvSpec, loadApiEnv } from '../src/app/env.js';
import { studioOnlyEnvNames } from '../src/app/role-env.js';
import { type ApiRole, contextRoles } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { SESSION_COOKIE, signIn } from './auth-helpers.js';
import { makeApiEnv } from './env-fixture.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { base, gameDeps, ids, lease, saveHeaders } from './saves-routes.fixture.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const src = join(import.meta.dirname, '../src');
const contextsWithRoutes = () =>
  readdirSync(src, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(src, entry.name, 'routes.ts')))
    .map((entry) => entry.name)
    .sort();

// The saves fixture's game, owned by a named creator (room grants carry the name; agent routes admit creators).
const owner: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'player@example.test',
  displayName: 'Kim',
  platformRole: 'none',
  capability: 'creator',
};
function ownerDeps() {
  const deps = gameDeps();
  deps.registry.principalResolvers.length = 0;
  installUsers(deps, [owner]);
  return deps;
}

async function appFor(role: ApiRole, deps = ownerDeps()) {
  // Like main.ts with a prod env: the studio-only commit service settings are unset.
  if (role === 'prod') Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
  const app = createApp(deps);
  const { mounted } = await scanRoutes(app, { deps, role });
  return { app, deps, mounted };
}

// A prod env: the fixture minus every studio-only (NUC) setting.
const prodEnv = (overrides: Record<string, string | undefined> = {}) => {
  const env = makeApiEnv({ OGM_API_ROLE: 'prod', ...overrides });
  for (const name of studioOnlyEnvNames) if (!(name in overrides)) delete env[name];
  return env;
};

describe('API roles', () => {
  it('gives every route context a role, so a new context cannot mount by accident', () => {
    expect(Object.keys(contextRoles).sort()).toEqual(contextsWithRoutes());
  });

  it('mounts only the player surface in prod', () => {
    const prod = Object.entries(contextRoles)
      .filter(([, roles]) => roles.includes('prod'))
      .map(([context]) => context);
    expect(prod).toEqual([
      'accounts',
      'achievements',
      'admin',
      'analytics',
      'auth',
      'creator-analytics',
      'credits',
      'devices',
      'game-access',
      'game-controls',
      'games',
      'health',
      'identity-sync',
      'invites',
      'link-preview',
      'notify',
      'play-tokens',
      'promotions',
      'published-design',
      'published-forks',
      'published-moments',
      'published-scenes',
      'releases',
      'reports',
      'rooms',
      'saves',
      'short-codes',
      'telemetry',
      'users',
    ]);
    const prodOnly = Object.entries(contextRoles).filter(([, roles]) => !roles.includes('studio'));
    expect(prodOnly.map(([context]) => context)).toEqual([
      'published-design',
      'published-forks',
      'published-moments',
      'published-scenes',
    ]);
  });

  it('never mounts a context with no role (a stale dist directory) and logs it', async () => {
    const deps = gameDeps();
    const root = new URL(`file://${join(import.meta.dirname, 'fixtures', 'unroled-context')}/`);
    for (const role of ['studio', 'prod'] as const) {
      expect((await scanRoutes(createApp(deps), { deps, root, role })).mounted).toEqual([]);
    }
    expect(deps.lines.filter(({ event }) => event === 'unroled_context')).toEqual([
      { event: 'unroled_context', context: 'zz-unroled' },
      { event: 'unroled_context', context: 'zz-unroled' },
    ]);
  });

  it('mounts every context in studio, as before roles', async () => {
    const studio = await appFor('studio');
    const unfiltered = await makeApp();
    expect(studio.mounted).toEqual(unfiltered.mounted);
    expect(studio.mounted.map(({ file }) => file.split('/')[0])).toEqual(
      contextsWithRoutes().filter((context) => !context.startsWith('published-')),
    );
  });
});

describe('prod role env', () => {
  it('boots without any NUC setting and defaults to studio', () => {
    expect(Object.keys(apiEnvSpec)).toEqual(expect.arrayContaining([...studioOnlyEnvNames]));
    const prod = loadApiEnv(prodEnv());
    expect([prod.OGM_API_ROLE, prod.OGM_COMMIT_INTERNAL_URL, prod.OGM_BUILDER_BOT_TOKEN]).toEqual([
      'prod',
      undefined,
      undefined,
    ]);
    expect(loadApiEnv(makeApiEnv()).OGM_API_ROLE).toBe('studio');
    expect(() => loadApiEnv(makeApiEnv({ OGM_COMMIT_INTERNAL_URL: undefined }))).toThrow(/OGM_COMMIT_INTERNAL_URL/);
  });

  it.each(studioOnlyEnvNames)('fails to boot with %s set', (name) => {
    expect(() => loadApiEnv(prodEnv({ [name]: 'http://127.0.0.1:4999' }))).toThrow(
      new RegExp(`${name} \\(studio-only, set in the prod role\\)`),
    );
  });

  it('rejects an unknown role', () => {
    expect(() => loadApiEnv(makeApiEnv({ OGM_API_ROLE: 'staging' }))).toThrow(
      /OGM_API_ROLE \(expected studio or prod\)/,
    );
  });
});

describe('prod role routes', () => {
  it('answers sign-in, the games list, a save and a room grant', async () => {
    vi.stubEnv('OGM_ALLOWED_EMAILS', 'kim@example.com');
    const { app, deps } = await appFor('prod');
    const outbox = () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kim@example.com');
    expect(session.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect((await app.request('/api/v1/games', { headers: { cookie: session } })).status).toBe(200);

    expect((await lease(app)).status).toBe(200);
    const saved = await app.request(`${base}/auto`, { method: 'PUT', headers: saveHeaders(1, 0), body: 'save' });
    expect(saved.status).toBe(200);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ roomId: 'room-1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const room = await app.request(`/api/v1/games/${ids.game}/rooms`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ branchId: ids.branch, buildId: ids.build }),
    });
    expect(room.status).toBe(201);
    const grant = await app.request('/api/v1/rooms/room-1/grant', { headers: asUser(ids.user) });
    expect(grant.status).toBe(200);
    expect(await grant.json()).toMatchObject({ grant: expect.any(String) });
  });

  it.each([
    '/api/v1/artifacts/bytes/g/b/index.html',
    '/api/v1/artifacts/preview-bytes/g/t/b/index.html',
    '/api/v1/artifacts/live-bytes/g/t/b/index.html',
    '/api/v1/artifacts/media/g/b/card/poster.png',
    `/blobs/sha256/${'a'.repeat(64)}`,
    `/api/v1/blobs/sha256/${'a'.repeat(64)}`,
    `/api/v1/games/${ids.game}/card-image/token`,
    `/api/v1/games/${ids.game}/new-game-logo/logo.png`,
    '/api/v1/link-preview/image/token.jpg',
  ])('serves no bytes at %s', async (path) => {
    const { app } = await appFor('prod');
    const response = await app.request(path, { headers: asUser(ids.user) });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'bytes_not_served_here' });
  });

  it('does not mount studio routes or the writes of read-only contexts', async () => {
    const { app, deps } = await appFor('prod');
    const user = asUser(ids.user);
    expect((await app.request('/api/v1/jobs', { headers: user })).status).toBe(404);
    expect((await app.request('/api/v1/new-game/logos', { headers: user })).status).toBe(404);
    const rename = await app.request(`/api/v1/games/${ids.game}`, {
      method: 'PATCH',
      headers: { ...user, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed' }),
    });
    expect(rename.status).toBe(404);
    expect(deps.db.select({ title: schema.games.title }).from(schema.games).get()?.title).toBe('Save routes');
    expect((await app.request(`/api/v1/games/${ids.game}`, { headers: user })).status).toBe(200);
    expect((await app.request(`/api/v1/games/${ids.game}/play`, { method: 'POST', headers: user })).status).toBe(200);
  });
});
