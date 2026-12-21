import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, insertBuild, now, setup } from './release-fixtures.js';

const player = 'u_01H7KMW81X8QF3B2N5D6V9C0AZ';
const gameplay = {
  layout: 'stick',
  stick: 'move',
  buttons: [{ action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' }],
};

function manifest(deps: ReturnType<typeof setup>['deps'], buildId: string, inputs: unknown) {
  const directory = join(deps.config.gamesRoot, ids.game, buildId);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ id: 'castle-game', inputs }));
}

async function released(visibility: 'listed' | 'private' = 'listed') {
  const { deps, source } = setup();
  deps.config.artifactReleaseGate = true;
  installUsers(deps, [
    {
      kind: 'user',
      userId: ids.user,
      displayName: 'Creator',
      platformRole: 'none',
      capability: 'creator',
      email: 'creator@example.test',
    },
    {
      kind: 'user',
      userId: player,
      displayName: 'Player',
      platformRole: 'none',
      capability: 'player',
      email: 'player@example.test',
    },
  ]);
  const buildId = insertBuild(deps, source);
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snap',
      gameId: ids.game,
      branchId: ids.main,
      buildId,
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
      buildId,
      snapshotId: 'snap',
      gitTag: 'castle-game/v1.0.0',
      kind: 'publish',
      changelogJson: '{}',
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ visibility, publishedReleaseId: 'release' }).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(buildId, ids.main);
  const { app } = await makeApp(deps);
  return { deps, source, app, buildId };
}

it("gives a player the published build's actions, icons and gameplay set", async () => {
  const { deps, source, app, buildId } = await released();
  manifest(deps, buildId, {
    actions: { move: 'stick', attack: 'button' },
    icons: { attack: 'attack', jump: 'some-future-icon' },
    controls: { gameplay, menu: { layout: 'tap', buttons: [] } },
    touchGroups: { left: [], right: ['attack'] },
  });
  // A newer draft does not leak to a player.
  const draft = insertBuild(deps, source, { id: ids.build2 });
  manifest(deps, draft, { actions: { draft: 'button' } });
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(draft, ids.main);

  const response = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player) });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    inputs: {
      actions: { move: 'stick', attack: 'button' },
      icons: { attack: 'attack', jump: 'action' },
      touchGroups: { left: [], right: ['attack'] },
      controls: { gameplay },
    },
  });
  const owner = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(ids.user) });
  expect(await owner.json()).toEqual({ inputs: { actions: { draft: 'button' } } });
});

it('drops a gameplay set that does not parse but keeps the actions', async () => {
  const { deps, app, buildId } = await released();
  manifest(deps, buildId, { actions: { move: 'stick' }, controls: { gameplay: { layout: 'wobble', buttons: [] } } });
  const response = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player) });
  expect(await response.json()).toEqual({ inputs: { actions: { move: 'stick' } } });
});

it('copies declared sets without a gameplay set as no gameplay controls', async () => {
  const { deps, app, buildId } = await released();
  manifest(deps, buildId, { actions: { move: 'stick' }, controls: { menu: { layout: 'tap', buttons: [] } } });
  const response = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player) });
  expect(await response.json()).toEqual({ inputs: { actions: { move: 'stick' }, controls: {} } });
});

it('needs a signed-in viewer', async () => {
  const { app } = await released();
  const response = await app.request(`/api/v1/games/${ids.game}/controls`);
  expect(response.status).toBe(401);
});

it('refuses a game the viewer cannot play with the same status as the game itself', async () => {
  const { deps, app, buildId } = await released('private');
  manifest(deps, buildId, { actions: { move: 'stick' }, controls: { gameplay } });
  const detail = await app.request(`/api/v1/games/${ids.game}`, { headers: asUser(player) });
  const controls = await app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player) });
  expect(detail.status).toBeGreaterThanOrEqual(400);
  expect(controls.status).toBe(detail.status);
  expect(await controls.text()).not.toContain('gameplay');
});

it('answers 404 for a build without a manifest or with invalid inputs', async () => {
  const { deps, app, buildId } = await released();
  const read = () => app.request(`/api/v1/games/${ids.game}/controls`, { headers: asUser(player) });
  let response = await read();
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: 'controls_not_found' });
  manifest(deps, buildId, { actions: { move: 'wiggle' } });
  expect((await read()).status).toBe(404);
  manifest(deps, buildId, undefined);
  response = await read();
  expect(response.status).toBe(404);
});
