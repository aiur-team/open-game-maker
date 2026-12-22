import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex } from '@ogm/asset-cards';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { createGameRow } from '../src/games/games.js';
import { asUser, installUsers, makeDeps, type TestUser } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const person = (userId: string, more: Partial<TestUser> = {}): TestUser => ({
  kind: 'user',
  userId,
  displayName: userId,
  email: `${userId}@example.test`,
  platformRole: 'none',
  capability: 'player',
  ...more,
});
const people = [
  person('player'),
  person('guest'),
  person('maker', { capability: 'creator' }),
  person('owner', { capability: 'creator' }),
  person('admin', { capability: 'creator', platformRole: 'admin' }),
];

let root: string;
let app: ReturnType<typeof createApp>;

/** Two games use the same assets: one on everybody's list, one only on its owner's and its guests'. */
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'catalog-listed-usage-'));
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  const packs = ['kenney-mini-dungeon', 'kenney-music-loops'].map((id) => ({ id, title: id, vendor: 'Kenney' }));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
  const index = await buildIndex(root);
  const assets = Object.fromEntries(index.cards.map(({ id }) => [id, [{ file: 'src/game.ts', line: 1 }]]));
  const use = { sha: null, builtAt: '2026-12-22T00:00:00.000Z', assets };
  mkdirSync(join(root, 'index'), { recursive: true });
  writeFileSync(
    join(root, 'index', 'used-in.json'),
    JSON.stringify({ version: 1, games: { 'listed-game': use, 'private-game': use } }),
  );
  await publishCatalog(root, index);

  const deps = makeDeps();
  installUsers(deps, people);
  const [listed, hidden] = ['Listed game', 'Private game'].map((title) =>
    createGameRow(deps.db, { ownerId: 'owner', title, repoVisibility: 'private' }),
  );
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, listed!.id)).run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: hidden!.id, userId: 'guest' }).run();
  app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
}, 100_000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

const requests: [string, string, object?][] = [
  ['an asset', `/api/catalog/assets/${encodeURIComponent(ORC)}`],
  ['a search', '/api/catalog/assets?q=orc&kind=model'],
  ['a search for tiles', '/api/catalog/assets?q=orc&kind=model&view=tile'],
  ['a search for editor tiles', '/api/catalog/assets?view=tile&editorKind=music'],
  ['the browser’s results', '/api/catalog/browser', { path: [], q: 'orc', results: true }],
  ['the browser’s categories', '/api/catalog/browser', { path: [] }],
  ['the browser’s editor results', '/api/catalog/browser', { path: [], results: true, editorKind: 'music' }],
];

it.each(requests)('names the games that use an asset from each person’s own list: %s', async (_name, path, body) => {
  const names: Record<string, string[]> = {};
  for (const { userId } of people) {
    const headers = { ...asUser(userId), ...(body && { 'content-type': 'application/json' }) };
    const response = await app.request(path, { headers, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
    expect(response.status).toBe(200);
    const games = [...(await response.text()).matchAll(/"game":"([^"]+)"/gu)].map(([, game]) => game!);
    names[userId] = [...new Set(games)].sort();
  }
  const both = ['listed-game', 'private-game'];
  expect(names).toEqual({ player: ['listed-game'], guest: both, maker: ['listed-game'], owner: both, admin: both });
});
