import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyIsFresh, notePull } from '../src/identity-sync/age.js';
import { createApp } from '../src/app/app.js';
import type { ApiRole } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import type { AppDeps } from '../src/app/types.js';
import { INTERNAL_TOKEN, makeDeps } from './helpers.js';

const PROMOTION_TOKEN = 'promotion-token-for-tests-0123456789';
const PROD_URL = 'https://prod.example.test';
const at = '2026-12-20T00:00:00.000Z';

afterEach(() => vi.restoreAllMocks());

async function appFor(role: ApiRole, config: Partial<AppDeps['config']>) {
  const deps = makeDeps();
  Object.assign(deps.config, { promotionToken: PROMOTION_TOKEN, ...config });
  if (role === 'prod') Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
  const app = createApp(deps);
  await scanRoutes(app, { deps, role });
  return { app, deps, sql: (text: string, ...args: unknown[]) => deps.sqlite.prepare(text).run(...args) };
}

type Side = Awaited<ReturnType<typeof appFor>>;

function addUser(side: Side, id: string, email: string) {
  side.sql(
    'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
    id,
    id,
    email,
  );
}
function addGame(side: Side, id: string, owner: string) {
  side.sql(
    `INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
     VALUES (?, ?, ?, 'listed', 'private', ?)`,
    id,
    owner,
    id,
    at,
  );
}
const allow = (side: Side, email: string, addedBy = 'admin') =>
  side.sql(`INSERT INTO allowed_users (email, role, added_by, added_at) VALUES (?, 'maker', ?, ?)`, email, addedBy, at);
const access = (side: Side, game: string, email: string, level: string) =>
  side.sql(
    `INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, ?, ?, 'u_kim', ?)`,
    game,
    email,
    level,
    at,
  );
const rows = (side: Side, text: string) => side.deps.sqlite.prepare(text).all();
const identityTables = (side: Side) =>
  ['user', 'allowed_users', 'game_access', 'game_grants', 'invitations', 'games'].map((table) =>
    rows(side, `SELECT * FROM "${table}" ORDER BY rowid`),
  );

async function setup() {
  const prod = await appFor('prod', {});
  const studio = await appFor('studio', { identitySource: 'prod', prodApiUrl: PROD_URL });
  for (const side of [prod, studio]) {
    addUser(side, 'u_kim', 'kim@example.test');
    allow(side, 'kim@example.test');
    addGame(side, 'g_shared', 'u_kim');
  }
  // Studio-only: a draft game with its own access row, a QA account, and an address prod has since removed.
  addGame(studio, 'g_draft', 'u_kim');
  access(studio, 'g_draft', 'kid@example.test', 'edit');
  allow(studio, 'qa+maker@app.example.test', 'qa-health');
  allow(studio, 'gone@example.test');
  // The studio never calls into anything but prod's /internal/sync route.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(PROD_URL);
    return prod.app.request(`${url.pathname}${url.search}`, init);
  });
  const pull = async () => {
    const response = await studio.app.request('/internal/sync/identities/pull', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { changed: boolean };
  };
  return { prod, studio, pull };
}

describe('prod to studio identity sync', () => {
  it('copies a new user and grant, drops a revoked grant, and re-runs as a no-op', async () => {
    const { prod, studio, pull } = await setup();
    // Created on prod: an account, its allow-list row, an edit grant and an accepted play invitation's grant.
    addUser(prod, 'u_ann', 'ann@example.test');
    allow(prod, 'ann@example.test');
    access(prod, 'g_shared', 'ann@example.test', 'edit');
    prod.sql(
      `INSERT INTO invitations (id, kind, email, token_hash, game_id, inviter_id, expires_at, accepted_at, accepted_by,
       created_at) VALUES ('inv_1', 'play', 'ann@example.test', 'secret-hash', 'g_shared', 'u_kim', ?, ?, 'u_ann', ?)`,
      at,
      at,
      at,
    );
    prod.sql(`INSERT INTO game_grants (game_id, user_id, source_invite_id) VALUES ('g_shared', 'u_ann', 'inv_1')`);

    expect(await pull()).toMatchObject({ changed: true });
    expect(rows(studio, `SELECT id FROM "user" ORDER BY id`)).toEqual([{ id: 'u_ann' }, { id: 'u_kim' }]);
    // Prod's allow list replaces the studio's, except the studio's own QA accounts.
    const allowed = rows(studio, 'SELECT email FROM allowed_users').map((row) => (row as { email: string }).email);
    expect(allowed).toEqual(
      expect.arrayContaining(['ann@example.test', 'kim@example.test', 'qa+maker@app.example.test']),
    );
    expect(allowed).not.toContain('gone@example.test');
    expect(rows(studio, 'SELECT game_id, email, access FROM game_access ORDER BY game_id')).toEqual([
      { game_id: 'g_draft', email: 'kid@example.test', access: 'edit' },
      { game_id: 'g_shared', email: 'ann@example.test', access: 'edit' },
    ]);
    expect(rows(studio, 'SELECT game_id, user_id FROM game_grants')).toEqual([
      { game_id: 'g_shared', user_id: 'u_ann' },
    ]);
    // No session, password or passkey crosses, and a synced invitation cannot be redeemed on the studio.
    expect(rows(studio, 'SELECT token_hash FROM invitations')).toEqual([{ token_hash: 'synced:inv_1' }]);

    const before = identityTables(studio);
    // One that changes nothing still says that the copy is up to date (#4734).
    notePull(studio.deps.db, 0);
    expect(copyIsFresh(studio.deps.db)).toBe(false);
    expect(await pull()).toEqual({ changed: false, cursor: expect.any(String) });
    expect(copyIsFresh(studio.deps.db)).toBe(true);
    expect(identityTables(studio)).toEqual(before);

    prod.sql(`DELETE FROM game_grants`);
    prod.sql(`DELETE FROM game_access WHERE email = 'ann@example.test'`);
    expect(await pull()).toMatchObject({ changed: true });
    expect(rows(studio, 'SELECT * FROM game_grants')).toEqual([]);
    expect(rows(studio, 'SELECT game_id FROM game_access')).toEqual([{ game_id: 'g_draft' }]);
  });

  it('serves the pull only with the promotion token and pulls only when the studio takes identities from prod', async () => {
    const { prod, studio } = await setup();
    const get = (token: string) =>
      prod.app.request('/internal/sync/identities', { headers: { authorization: `Bearer ${token}` } });
    expect((await get(INTERNAL_TOKEN)).status).toBe(401);
    expect((await get(PROMOTION_TOKEN)).status).toBe(200);
    // Prod mounts the route read-only: nobody can make prod pull.
    const prodPull = await prod.app.request('/internal/sync/identities/pull', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    expect(prodPull.status).toBe(404);
    expect((await studio.app.request('/internal/sync/identities/pull', { method: 'POST' })).status).toBe(401);

    const local = await appFor('studio', {});
    const refused = await local.app.request('/internal/sync/identities/pull', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    expect(refused.status).toBe(409);
  });

  it('refuses studio writes to synced tables while identities come from prod', async () => {
    const { studio } = await setup();
    const write = await studio.app.request('/api/v1/games/g_shared/access/ann%40example.test', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ access: 'edit' }),
    });
    expect(write.status).toBe(409);
    expect(await write.json()).toEqual({ error: 'identity_from_prod' });
    const invite = await studio.app.request('/api/v1/invites', { method: 'POST', body: '{}' });
    expect(invite.status).toBe(409);
    for (const method of ['PUT', 'DELETE'])
      expect((await studio.app.request('/api/v1/games/g_shared/owners/u_ann', { method })).status).toBe(409);
  });
});

it('copies further owners, and keeps its own beside a prod that does not know them yet (#5063)', async () => {
  const { prod, studio, pull } = await setup();
  const owns = (side: Side, game: string, user: string) =>
    side.sql('INSERT INTO game_owners (game_id, user_id, added_by, added_at) VALUES (?, ?, ?, ?)', game, user, 'x', at);
  addUser(prod, 'u_ann', 'ann@example.test');
  addUser(studio, 'u_bo', 'bo@example.test');
  addUser(prod, 'u_bo', 'bo@example.test');
  owns(studio, 'g_draft', 'u_bo');
  owns(studio, 'g_shared', 'u_bo');
  const current = vi.mocked(globalThis.fetch).getMockImplementation()!;
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const body = (await (await current(input, init)).json()) as { rows: { game_owners?: unknown } | null };
    delete body.rows?.game_owners;
    return Response.json(body);
  });
  const copied = () => rows(studio, 'SELECT game_id, user_id FROM game_owners ORDER BY game_id, user_id');
  expect(await pull()).toMatchObject({ changed: true });
  expect(copied()).toEqual([
    { game_id: 'g_draft', user_id: 'u_bo' },
    { game_id: 'g_shared', user_id: 'u_bo' },
  ]);

  vi.mocked(globalThis.fetch).mockImplementation(current);
  owns(prod, 'g_shared', 'u_ann');
  await pull();
  expect(copied()).toEqual([
    { game_id: 'g_draft', user_id: 'u_bo' },
    { game_id: 'g_shared', user_id: 'u_ann' },
  ]);
});
