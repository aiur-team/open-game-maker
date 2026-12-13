import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { gameMedia } from '../src/games/media.js';
import { ids, insertBuild, now, setup } from './release-fixtures.js';

it('keeps listed game media on the published build when a legacy hook stages a newer build', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  for (const id of [ids.build, ids.build2]) {
    const dir = join(deps.config.gamesRoot, ids.game, id);
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, '.complete'), '');
    writeFileSync(join(dir, 'media/thumbnail.png'), 'image');
  }
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snap',
      gameId: ids.game,
      branchId: ids.main,
      buildId: ids.build,
      headRev: 0,
      sha256: 'a'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'release',
      gameId: ids.game,
      seq: 1,
      version: '1.0.0',
      buildId: ids.build,
      snapshotId: 'snap',
      gitTag: 'game/v1.0.0',
      kind: 'publish',
      changelogJson: '{}',
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ visibility: 'listed', publishedReleaseId: 'release' }).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build2, ids.main);

  const media = (await gameMedia(deps, [ids.game])).get(ids.game);
  expect(media?.coverUrl).toContain(`/${ids.build}/media/thumbnail.png`);
});

it('does not expose artwork from an unchecked first build of a listed game', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source, { status: 'failed' });
  const dir = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, '.complete'), '');
  writeFileSync(join(dir, 'media/thumbnail.png'), 'image');
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);

  expect((await gameMedia(deps, [ids.game])).get(ids.game)).not.toHaveProperty('coverUrl');
});

it('preserves media for a legacy tested main build with no release', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const dir = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, '.complete'), '');
  writeFileSync(join(dir, 'media/thumbnail.png'), 'image');
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
  expect((await gameMedia(deps, [ids.game])).get(ids.game)?.coverUrl).toContain(`/${ids.build}/media/thumbnail.png`);
  insertBuild(deps, source, { id: ids.build2, status: 'failed' });
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build2, ids.main);
  expect((await gameMedia(deps, [ids.game])).get(ids.game)?.coverUrl).toContain(`/${ids.build}/media/thumbnail.png`);
  deps.db
    .insert(schema.publishChecks)
    .values({
      id: 'pc_new',
      gameId: ids.game,
      buildId: ids.build,
      gitSha: 'a'.repeat(40),
      surface: 'game',
      sizesJson: '[]',
      checksJson: '[]',
      result: 'passed',
      createdAt: now,
    })
    .run();
  expect((await gameMedia(deps, [ids.game])).get(ids.game)).not.toHaveProperty('coverUrl');
});

it('provides the current build gallery only to an editor and rejects missing or unsafe paths', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
  const dir = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(dir, 'ui-library'), { recursive: true });
  writeFileSync(join(dir, 'ui-library/States.dc.html'), 'gallery');
  const sidecar = {
    description: 'Game',
    tags: [],
    loadingMusic: '',
    logoInArt: false,
    uiLibrary: 'ui-library/States.dc.html',
  };
  writeFileSync(join(dir, '.ogm-display.json'), JSON.stringify(sidecar));
  const editor = {
    principal: {
      kind: 'user' as const,
      userId: ids.user,
      displayName: 'Creator',
      platformRole: 'none' as const,
      capability: 'creator' as const,
    },
    headers: new Headers(),
  };
  const media = (await gameMedia(deps, [ids.game], editor)).get(ids.game);
  expect(media).toMatchObject({ uiLibrary: 'ui-library/States.dc.html', uiLibraryBuildId: ids.build });
  expect((await gameMedia(deps, [ids.game])).get(ids.game)).not.toHaveProperty('uiLibrary');
  for (const path of ['ui-library/missing.html', '../manifest.json', 'https://example.test/a.html']) {
    writeFileSync(join(dir, '.ogm-display.json'), JSON.stringify({ ...sidecar, uiLibrary: path }));
    expect((await gameMedia(deps, [ids.game], editor)).get(ids.game)).not.toHaveProperty('uiLibrary');
  }
  writeFileSync(join(dir, '.ogm-display.json'), JSON.stringify(sidecar));
  const qa = {
    ...editor,
    principal: { ...editor.principal, userId: 'qa-user', platformRole: 'qa' as const, capability: 'player' as const },
  };
  expect((await gameMedia(deps, [ids.game], qa)).get(ids.game)).toMatchObject({
    uiLibrary: 'ui-library/States.dc.html',
    uiLibraryBuildId: ids.build,
  });
  deps.db.update(schema.builds).set({ status: 'failed' }).run();
  expect((await gameMedia(deps, [ids.game], editor)).get(ids.game)).not.toHaveProperty('uiLibrary');
  deps.db.update(schema.builds).set({ status: 'tested', artifact: 'gc' }).run();
  expect((await gameMedia(deps, [ids.game], qa)).get(ids.game)).not.toHaveProperty('uiLibrary');
});
