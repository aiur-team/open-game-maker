import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { repoMovesDirectory } from '@ogm/game-repo-template/release-commit-map';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

const CREATOR = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const GAME = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const OLD = 'a'.repeat(40);
const NOW = '2026-11-01T00:00:00.000Z';

let home: string;
beforeEach(() => vi.stubEnv('HOME', (home = testTempDir('ogm-moved-home-'))));
afterEach(() => vi.unstubAllEnvs());

/** The game's own repository; the stored build and the version's fork point still name the shared one's commit. */
async function movedGame() {
  const root = testTempDir('ogm-moved-game-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args])
      .toString()
      .trim();
  const commit = (name: string) => {
    writeFileSync(
      join(root, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'chunky-low-poly', pov: 'follow', assets: [asset(name)] }),
    );
    git('add', '.');
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD');
  };
  const asset = (name: string) => ({
    ...{
      id: `t3:fixture/${name}`,
      path: `${name}.glb`,
      source: 'vendored',
      sha256: 'b'.repeat(64),
      license: 'fixture',
    },
    rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
    added: '2026-11-01',
  });
  git('init', '-q');
  const released = commit('released');
  const head = commit('today');

  const deps = makeDeps();
  installUsers(deps, [
    {
      ...{ kind: 'user', userId: CREATOR, email: 'creator@example.test', displayName: 'Creator' },
      ...{ platformRole: 'none', capability: 'creator' },
    },
  ]);
  const game = { id: GAME, ownerId: CREATOR, slug: 'lantern', title: 'Lantern', createdAt: NOW };
  const repo = { githubOwner: 'studio', githubRepo: 'lantern', githubPath: '', repoVisibility: 'private' } as const;
  deps.db
    .insert(schema.games)
    .values({ ...game, ...repo, visibility: 'private' })
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      ...{ slug: 'lantern', repo: 'studio/lantern', checkoutPath: root, unit: 'lantern.service' },
      ...{ envFile: '/lantern.env', port: 34567, status: 'idle', createdAt: NOW },
    })
    .run();
  const { app } = await makeApp(deps);
  const branch = async (body: object) =>
    app.request(`/api/v1/games/${GAME}/branches`, {
      method: 'POST',
      headers: { ...asUser(CREATOR), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const { id: branchId } = (await (await branch({ name: 'before' })).json()) as { id: string };
  deps.db.update(schema.branches).set({ forkGitSha: OLD }).where(eq(schema.branches.id, branchId)).run();
  deps.db
    .insert(schema.builds)
    .values({
      ...{ id: 'build_1', gameId: GAME, branchId, gitSha: OLD, sdkVersion: '1', saveSchemaVersion: 0 },
      ...{ achievementCatalogHash: 'hash', status: 'tested', artifact: 'present', artifactPath: 'build' },
      createdAt: NOW,
    })
    .run();
  const assets = async (query: string) => {
    const response = await app.request(`/api/v1/games/${GAME}/scenery/source?${query}`, { headers: asUser(CREATOR) });
    const body = (await response.json()) as { assets?: { id: string }[] };
    return body.assets?.map(({ id }) => id) ?? response.status;
  };
  const map = (commits: Record<string, string>, oldRepo = 'studio/games', newRepo = 'studio/lantern') => {
    mkdirSync(repoMovesDirectory(home), { recursive: true });
    writeFileSync(
      join(repoMovesDirectory(home), `${GAME}.json`),
      JSON.stringify({ oldRepo, newRepo, commits, setup: head }),
    );
  };
  return { deps, branch, branchId, assets, map, released, git };
}

it('reads a build and a version from before the move at their commits in the new repository', async () => {
  const { branch, branchId, assets, map, released } = await movedGame();
  map({ [OLD]: released });
  expect(await assets('build=build_1')).toEqual(['t3:fixture/released']);
  expect(await assets(`branch=${branchId}`)).toEqual(['t3:fixture/released']);
  const child = await branch({ name: 'child', fromBranchId: branchId });
  expect(child.status).toBe(201);
  expect(await child.json()).toMatchObject({ forkPoint: { gitSha: released } });
});

it('logs what to do when the commit is missing from the map', async () => {
  const { deps, assets, map } = await movedGame();
  map({});
  expect(await assets('build=build_1')).toBe(404);
  expect(deps.lines).toContainEqual({
    event: 'release-commit-map',
    gameId: GAME,
    message: expect.stringContaining(`${OLD} is not in ~/.config/ogm/repo-moves/${GAME}.json`),
  });
});

it('shows a version whose branch exists, whatever the map says', async () => {
  const { branchId, assets, map, git } = await movedGame();
  map({}, 'studio/games', 'studio/elsewhere');
  expect(await assets(`branch=${branchId}`)).toBe(404);
  git('update-ref', `refs/heads/branch/${branchId}`, 'HEAD');
  expect(await assets(`branch=${branchId}`)).toEqual(['t3:fixture/today']);
});

it('ignores the map of a game that is registered at its old repository', async () => {
  const { deps, assets, map, released } = await movedGame();
  map({ [OLD]: released }, 'studio/lantern', 'studio/elsewhere');
  expect(await assets('build=build_1')).toBe(404);
  expect(deps.lines.filter(({ event }) => event === 'release-commit-map')).toEqual([]);
});
