import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { gameManifestSchema, type GameManifest } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { currentPublishedBuild } from '../src/artifacts/published.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

// No game on prod has a release until #1505 ships private releases and their backfill. With the gate off, a private
// family game's tested main build must stay playable for its members, or every game stops loading (2026-11-28).
describe('artifact release gate', () => {
  function gated(on: boolean) {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: ids.build });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    return { deps: { ...deps, config: { ...deps.config, artifactReleaseGate: on } }, source };
  }

  it('treats the tested main build as the playable build while the gate is off', () => {
    const { deps } = gated(false);
    expect(currentPublishedBuild(deps, ids.game)).toBe(ids.build);
  });

  it('never offers an untested main build while the gate is off', () => {
    const { deps } = gated(false);
    deps.db.update(schema.builds).set({ status: 'building' }).where(eq(schema.builds.id, ids.build)).run();
    expect(currentPublishedBuild(deps, ids.game)).toBeUndefined();
  });

  it('requires a release for the playable build while the gate is on', () => {
    const { deps } = gated(true);
    expect(currentPublishedBuild(deps, ids.game)).toBeUndefined();
  });

  it('advertises the same build that the export API can choose', async () => {
    const { deps } = gated(false);
    const { app } = await makeApp(deps);
    const details = () => app.request(`/api/v1/games/${ids.game}`, { headers: asUser(ids.user) });

    expect(await (await details()).json()).toMatchObject({ exportBuildId: ids.build });

    deps.config.artifactReleaseGate = true;
    const gatedDetail = await details();
    expect(gatedDetail.status).toBe(200);
    expect(await gatedDetail.json()).not.toHaveProperty('exportBuildId');
  });

  it('projects handheld details from the export build and diagnoses its Mini requirements', async () => {
    const { deps, source } = gated(false);
    insertBuild(deps, source, { id: ids.build2 });
    const manifest = {
      id: 'castle-game',
      sdk: '1.0.0',
      title: 'Game',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 240, h: 160 }, fit: 'fixed' },
      view: 'iso',
      dimension: '3d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      portable: {
        standard: 1,
        targets: ['mini', 'deck'],
        requires: ['webgl2'],
        entries: {
          mini: { entry: 'mini.js', requires: ['keyboard'] },
          deck: { entry: 'deck.js', requires: ['webgl2', 'keyboard'] },
        },
        render: { default: { api: 'webgl2', fit: 'fixed' } },
      },
    } satisfies GameManifest;
    writeFileSync(
      join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json'),
      JSON.stringify(gameManifestSchema.parse(manifest)),
    );
    writeFileSync(
      join(deps.config.gamesRoot, ids.game, ids.build2, 'manifest.json'),
      JSON.stringify({ ...manifest, dimension: '2d', portable: undefined }),
    );
    const { app } = await makeApp(deps);
    const init = { headers: asUser(ids.user) };
    const detail = await app.request(`/api/v1/games/${ids.game}`, init);
    expect(await detail.json()).toMatchObject({
      exportBuildId: ids.build,
      exportGame: { requires3d: true, deckRequirements: ['webgl2', 'keyboard'], isGbaRom: false },
    });

    const compat = await app.request(`/api/v1/games/${ids.game}/exports/compat?target=miyoo-mini`, init);
    expect(await compat.json()).toMatchObject({
      buildId: ids.build,
      checks: [{ key: 'kind', ok: false, reason: 'Requires keyboard' }],
    });

    writeFileSync(
      join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json'),
      JSON.stringify(
        gameManifestSchema.parse({
          ...manifest,
          dimension: '2d',
          portable: {
            ...manifest.portable,
            requires: [],
            entries: undefined,
            render: {
              default: { api: 'canvas2d-subset', fit: 'fixed' },
              mini: { api: 'webgl2', fit: 'fixed' },
            },
          },
        }),
      ),
    );
    const rendererCheck = await app.request(`/api/v1/games/${ids.game}/exports/compat?target=miyoo-mini`, init);
    expect(await rendererCheck.json()).toMatchObject({
      buildId: ids.build,
      checks: [{ key: 'kind', ok: false, reason: 'Requires webgl2' }],
    });
  });

  it('leaves export unavailable to a read-only QA player', async () => {
    const { deps } = gated(false);
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'qa-user',
        displayName: 'QA',
        email: 'qa@example.test',
        platformRole: 'qa',
        capability: 'creator',
      },
    ]);
    const { app } = await makeApp(deps);
    const response = await app.request(`/api/v1/games/${ids.game}`, { headers: asUser('qa-user') });

    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('exportBuildId');
  });
});
