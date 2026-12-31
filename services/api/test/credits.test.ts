import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import { createApp } from '../src/app/app.js';
import { creditsRoutes } from '../src/credits/routes.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const now = '2026-11-02T20:00:00.000Z';
const owner = 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV';

function pack(id: string, privatePack = false) {
  return {
    pack: id,
    title: id === 'synty' ? 'Synty Pack' : 'Open Pack',
    license: id === 'synty' ? 'LicenseRef-synty-personal' : 'CC0-1.0',
    licenseSource: 'License.txt',
    attribution: 'none required',
    source: { label: 'Vendor', url: `https://example.test/${id}` },
    private: privatePack,
  };
}

function addGame(
  deps: ReturnType<typeof makeDeps>,
  gameId: string,
  buildId: string,
  packs: unknown[],
  ownerId = owner,
) {
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId,
      title: gameId,
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  const branch = ensureMainBranch(deps.sqlite, gameId, { now: new Date(now) });
  const artifactPath = join(deps.config.gamesRoot, gameId, buildId);
  mkdirSync(artifactPath, { recursive: true });
  writeFileSync(join(artifactPath, 'credits.json'), JSON.stringify({ version: 1, packs }));
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId,
      branchId: branch.id,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath,
      createdAt: now,
    })
    .run();
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, branch.id)).run();
}

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: owner,
      displayName: 'Owner',
      platformRole: 'none',
      capability: 'creator',
      email: 'owner@example.test',
    },
  ]);
  return { ...(await makeApp(deps)), deps };
}

describe('GET /api/v1/credits', () => {
  it('serves display credits without reading the asset catalogue and preserves build metadata', async () => {
    const { deps } = await setup();
    const generated = { ...pack('open'), aiGenerated: true };
    addGame(deps, 'g_one', 'build_one', [generated]);
    const app = createApp(deps);
    // An unreadable library must not prevent displaying credits from the build.
    app.route('/api/v1', creditsRoutes('/dev/null'));
    const response = await app.request('/api/v1/credits?view=display&gameId=g_one&buildId=build_one', {
      headers: asUser(owner),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, packs: [generated] });
  });
  it('badges a legacy AI pack from the published snapshot while intake changes the source cards', async () => {
    const { deps } = await setup();
    const root = mkdtempSync(join(tmpdir(), 'ogm-credit-catalog-'));
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    const index = await buildIndex(root);
    const card = Object.values(index.collections)[0]!;
    card.generation = { method: 'ai', tool: 'fixture generator' };
    await writeIndex(root, index);
    const published = join(root, 'index', 'cards.index.json');
    const { ino } = statSync(published);
    rmSync(join(root, 'packs'), { recursive: true });
    const packId = card.id.slice(3).split('@')[0]!;
    addGame(deps, 'g_one', 'build_one', [pack(packId), pack('authored')]);
    const app = createApp(deps);
    app.route('/api/v1', creditsRoutes(root));
    const response = await app.request('/api/v1/credits', { headers: asUser(owner) });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { packs: Array<{ pack: string; aiGenerated?: boolean }> };
    expect(body.packs.find((item) => item.pack === packId)?.aiGenerated).toBe(true);
    expect(body.packs.find((item) => item.pack === 'authored')?.aiGenerated).toBeUndefined();
    expect(statSync(published).ino).toBe(ino);
  });
  it('deduplicates packs from every game the caller may see and keeps private packs visible', async () => {
    const { app, deps } = await setup();
    addGame(deps, 'g_one', 'build_one', [pack('open')]);
    addGame(deps, 'g_two', 'build_two', [pack('open'), pack('synty', true)]);
    // Another account's private game is not the caller's to list (core#2272), so its packs stay out.
    addGame(deps, 'g_other', 'build_other', [pack('hidden', true)], 'u_01ARZ3NDEKTSV4RRFFQ69G5FBV');

    const response = await app.request('/api/v1/credits', { headers: asUser(owner) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, packs: [pack('open'), pack('synty', true)] });
  });

  it('lists both credits when two games credit one pack differently', async () => {
    const { app, deps } = await setup();
    const other = { ...pack('open'), attribution: 'Another Author' };
    addGame(deps, 'g_one', 'build_one', [pack('open')]);
    addGame(deps, 'g_two', 'build_two', [other]);

    const response = await app.request('/api/v1/credits', { headers: asUser(owner) });

    expect(response.status).toBe(200);
    const { packs } = (await response.json()) as { packs: unknown[] };
    expect(packs).toHaveLength(2);
    expect(packs).toEqual(expect.arrayContaining([pack('open'), other]));
  });

  it('returns the exact authorized game build for the pause HUD', async () => {
    const { app, deps } = await setup();
    addGame(deps, 'g_one', 'build_one', [pack('open')]);

    const response = await app.request('/api/v1/credits?gameId=g_one&buildId=build_one', {
      headers: asUser(owner),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 1, packs: [pack('open')] });
  });

  it('requires a signed-in account', async () => {
    const { app } = await setup();
    expect((await app.request('/api/v1/credits')).status).toBe(401);
  });

  it("does not expose another account's private build through exact-build lookup", async () => {
    const { app, deps } = await setup();
    addGame(deps, 'g_other', 'build_other', [pack('synty', true)], 'u_01ARZ3NDEKTSV4RRFFQ69G5FBV');

    const response = await app.request('/api/v1/credits?gameId=g_other&buildId=build_other', {
      headers: asUser(owner),
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'credits_not_found' });
  });

  it('requires game and build identifiers together', async () => {
    const { app } = await setup();
    expect((await app.request('/api/v1/credits?gameId=g_one', { headers: asUser(owner) })).status).toBe(400);
  });
});
