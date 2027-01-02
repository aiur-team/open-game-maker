import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { createGameRow } from '../../src/games/games.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

// `ops/bin/ogm-qa-game-health` reads the database to choose the accounts that open a game. An account the API turns
// away reads as a broken game, and one that is left out hides one (#3749): both must be exactly the API's answer.
const inventory = new URL('../../../../ops/bin/game-health-inventory.ts', import.meta.url).href;
const roles = ['player', 'maker', 'admin'] as const;
const fixed = (role: string) => `qa-health-${role}@app.example.test`;
const at = '2026-12-22T10:00:00.000Z';

afterEach(() => vi.unstubAllEnvs());

/** Which accounts the check opens each game with, read from a copy of the database as on the host. */
function checkedRoles(dir: string, database: Uint8Array): Record<string, string[]> {
  const path = join(dir, 'ogm.sqlite3');
  writeFileSync(path, database);
  const script = `import { healthRows } from ${JSON.stringify(inventory)};
    const { rows } = healthRows(process.argv[1], false);
    process.stdout.write(JSON.stringify(Object.fromEntries(rows.map(({ id, roles }) => [id, roles]))));`;
  // eslint-disable-next-line no-restricted-properties -- the host's script inherits the test's PATH and temp root.
  const env = { ...process.env, OGM_ENV_DIR: dir };
  const args = ['--input-type=module', '-e', script, path];
  return JSON.parse(execFileSync(process.execPath, args, { env, encoding: 'utf8' })) as Record<string, string[]>;
}

async function host() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const dir = testTempDir('ogm-health-roles-');
  const cookies = new Map<string, string>();
  for (const role of roles) {
    const response = await app.request('/internal/qa/health-session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify({ email: fixed(role), role }),
    });
    const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
    cookies.set(role, `${cookie.name}=${cookie.value}`);
    writeFileSync(join(dir, `qa-health-${role}.env`), `OGM_QA_SESSION_EMAIL=${fixed(role)}\n`);
  }
  const userId = (role: string) =>
    deps.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, fixed(role)))
      .get()!.id;
  const game = (title: string, change: Partial<typeof schema.games.$inferInsert> = {}) => {
    const { id } = createGameRow(deps.db, { ownerId: 'u_owner', title, repoVisibility: 'private' });
    if (Object.keys(change).length) deps.db.update(schema.games).set(change).where(eq(schema.games.id, id)).run();
    return id;
  };
  const build = (gameId: string) => {
    const branch = { id: `br_${gameId}`, gameId, name: 'main', gitRef: 'main', createdBy: 'u_owner', createdAt: at };
    deps.db
      .insert(schema.branches)
      .values({ ...branch, status: 'active', latestBuildId: `b_${gameId}` })
      .run();
    deps.db
      .insert(schema.builds)
      .values({
        id: `b_${gameId}`,
        gameId,
        branchId: branch.id,
        gitSha: 'a'.repeat(40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: '/unused',
        createdAt: at,
      })
      .run();
    return gameId;
  };
  const invite = (gameId: string, role: string) => {
    const id = `i_${gameId}`;
    deps.db
      .insert(schema.invitations)
      .values({
        id,
        kind: 'play',
        gameId,
        email: fixed(role),
        inviterId: 'u_owner',
        tokenHash: id,
        createdAt: at,
        expiresAt: at,
      })
      .run();
    deps.db
      .insert(schema.gameGrants)
      .values({ gameId, userId: userId(role), sourceInviteId: id })
      .run();
  };
  /** What the owner chose for somebody. The API drops a Hide without an audit record: an old default, not a choice. */
  const share = (gameId: string, role: string, access: 'hide' | 'play' | 'edit') => {
    const choice = { gameId, email: fixed(role), access };
    deps.db
      .insert(schema.gameAccess)
      .values({ ...choice, updatedBy: 'u_owner', updatedAt: at })
      .run();
    deps.db
      .insert(schema.gameAccessAudit)
      .values({ ...choice, id: `a_${gameId}`, actorId: 'u_owner', createdAt: at })
      .run();
  };
  const checked = () => checkedRoles(dir, deps.sqlite.serialize());
  /** Which accounts find the game in their list and may open it. */
  const letIn = async (id: string) => {
    const answers = await Promise.all(
      roles.map(async (role) => {
        const headers = { cookie: cookies.get(role)! };
        const list = (await (await app.request('/api/v1/games', { headers })).json()) as { games: { id: string }[] };
        const { status } = await app.request(`/api/v1/games/${id}`, { headers });
        return status === 200 && list.games.some((game) => game.id === id) ? [role] : [];
      }),
    );
    return answers.flat();
  };
  return { deps, userId, game, build, invite, share, checked, letIn };
}

it('opens each game with exactly the accounts that the API lets in', async () => {
  const { deps, userId, game, build, invite, share, checked, letIn } = await host();
  const games = {
    listed: build(game('Listed', { visibility: 'listed' })),
    private: build(game('Private')),
    invited: build(game('Invited player')),
    early: build(game('Early access for the maker')),
    shared: build(game('Shared for play')),
    edited: build(game('Shared for editing')),
    hidden: build(game('Invited, then hidden')),
    member: build(game('Open to every signed-in account')),
  };
  invite(games.invited, 'player');
  deps.db
    .insert(schema.gameEarlyAccess)
    .values({ gameId: games.early, userId: userId('maker') })
    .run();
  share(games.shared, 'player', 'play');
  share(games.edited, 'maker', 'edit');
  invite(games.hidden, 'player');
  share(games.hidden, 'player', 'hide');
  vi.stubEnv('OGM_MEMBER_GAMES', `${games.member}, ${games.hidden}`);
  const opened = checked();
  expect(Object.fromEntries(Object.entries(games).map(([name, id]) => [name, opened[id]]))).toEqual({
    listed: ['player', 'maker', 'admin'],
    private: ['admin'],
    invited: ['player', 'admin'],
    early: ['maker', 'admin'],
    shared: ['player', 'admin'],
    edited: ['maker', 'admin'],
    hidden: ['maker', 'admin'],
    member: ['player', 'maker', 'admin'],
  });
  for (const [name, id] of Object.entries(games)) expect(await letIn(id), name).toEqual(opened[id]);
}, 60_000);

it('leaves out test games, which only test accounts find in their list, and a game that is still being made', async () => {
  const { game, build, checked, letIn } = await host();
  const test = build(game('Leftover', { visibility: 'listed', test: true }));
  game('Being made');
  const listed = build(game('Listed', { visibility: 'listed' }));
  expect(await letIn(test)).toEqual(['player', 'maker']);
  expect(Object.keys(checked())).toEqual([listed]);
}, 60_000);
