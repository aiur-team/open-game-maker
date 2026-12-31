import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { installAuthRoutes } from '../fixtures/auth-routes';
import { mockGamesRoutes } from '../fixtures/games-routes';

const games = (
  JSON.parse(readFileSync(new URL('../fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  }
).games;
const release = (id: string, version: string, seq: number) => ({
  id,
  version,
  seq,
  buildId: `build_${seq}`,
  gameId: 'g_1',
  snapshotId: `snapshot_${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: '2026-12-14T12:00:00Z',
  changelog: { summary: 'Added a room', items: [{ kind: 'add', text: 'Added a room' }] },
});

/** The sample game's card on the games list, with everything its Versions window asks for. Returns the tile to press. */
export async function openVersions(page: Page, who: 'maker' | 'player') {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const json = (path: string, body: object) =>
    page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json: body }));
  const maker = who === 'maker';
  await json('jobs?gameId=*', { jobs: [] });
  await json('me/commands', { commands: [] });
  await json('budget/status', { unitLabel: 'coins' });
  await json('games', {
    games: games.map((game) => ({ ...game, canManageAccess: maker, canEdit: maker, canPlay: true })),
  });
  await json('games/*/access', { users: [] });
  await json('games/g_1', {
    ...games[0],
    canEdit: maker,
    canManageRelease: maker,
    visibility: 'listed',
    releaseState: 'released',
    repoVisibility: 'private',
  });
  await json('games/g_1/previews', {
    previews: [
      {
        ticket: '12',
        buildId: 'preview-00000000-0000-4000-8000-000000000001',
        createdAt: '2026-12-16T12:00:00Z',
        title: 'Boss arena',
      },
    ],
  });
  await json('games/g_1/releases', { releases: [release('r1', '1.0.0', 1), release('r2', '2.0.0', 2)] });
  await json('games/g_1/branches', {
    branches: [{ id: 'main', name: 'main', status: 'active', version: '2.0.1', latestBuildId: 'build_2' }],
  });
  await json('games/g_1/builds', {
    builds: [{ id: 'build_2', branchId: 'main', status: 'tested', artifact: 'present' }],
  });
  await json('games/g_1/rollback-preview?*', { affectedSaves: 0 });
  await json('games/g_1/publish-preview?*', { version: '3.0.0', changelog: { summary: 'New', items: [] } });
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
  const tile = page.locator('.mf-tool').getByRole('button', { name: /^Versions/ });
  await tile.scrollIntoViewIfNeeded();
  return tile;
}
