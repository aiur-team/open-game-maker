import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneDoc, SceneHead } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { FsBaseDocSource } from '../src/design/base-doc.js';
import { publishArchive } from '../src/operator/publish.js';
import { releaseRuntimeFor } from '../src/releases/routes.js';
import { builtFiles, CHECK_ID, ids, manifest, SHA, world } from './builds/fixtures.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { now, publish } from './release-fixtures.js';

const NEXT = ['f'.repeat(40), 'pc_newer'] as const;
const PLAYER = { id: 'player', email: 'player@example.test' };
const map = {
  ...{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene' },
  subcategories: [{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Dungeon pool' } }],
};

/** What the creator and the game decide about a scene. */
type Decided = { inPool?: boolean; fields?: Record<string, number>; checked?: boolean; refused?: string };
type Saved = { scene: string; rev: number };
type Change = (game: Awaited<ReturnType<typeof game>>, hall: Saved) => Promise<unknown>;

/** A private game with its creator, somebody who may only play it, and the builds that the host makes of it. */
async function game() {
  const { deps } = world();
  releaseRuntimeFor(deps).source = new FsBaseDocSource(deps.config.gamesRoot);
  const checkoutPath = testTempDir('ogm-scenes-waiting-');
  mkdirSync(join(checkoutPath, 'games', 'castle-game'), { recursive: true });
  deps.db
    .insert(schema.gameDaemons)
    .values({
      ...{ slug: 'castle-game', repo: 'instance/games', checkoutPath, unit: 'castle-game.service', port: 34568 },
      ...{ envFile: '/castle-game.env', status: 'idle', createdAt: now },
    })
    .run();
  const at = new Date(now);
  deps.db
    .insert(schema.user)
    .values({ ...PLAYER, name: 'Player', emailVerified: true, createdAt: at, updatedAt: at })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: PLAYER.email, access: 'play', updatedBy: ids.user, updatedAt: now })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: PLAYER.id, email: PLAYER.email, platformRole: 'none', capability: 'player' },
  ]);
  const { app } = await makeApp(deps);

  const send = async <T>(method: string, path: string, body?: unknown, user: string = ids.user): Promise<T> => {
    const response = await app.request(`/api/v1/games/${ids.game}${path}`, {
      method,
      headers: { ...asUser(user), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  };
  /** The creator decides about a scene, and the game open in his editor checks what is saved. */
  const decide = async (scene: string, rev: number, { checked = true, refused, ...decided }: Decided = {}) => {
    const { fields } = await send<{ fields: unknown }>('PATCH', `/editor/scenes/${scene}`, {
      inPool: true,
      ...decided,
    });
    if (checked) await send('PUT', `/editor/scenes/${scene}/check`, { rev, fields, refused: refused ?? null });
  };
  /** He paints `width` tiles of a scene, a new one without `scene`. */
  const paint = async (width: number, decided?: Decided, scene?: string) => {
    const { rev: baseRev, doc } = await (scene
      ? send<SceneHead>('GET', `/editor/scenes/${scene}`)
      : send<SceneHead>('POST', '/editor/scenes', { name: 'Hall' }));
    const tiles = Object.fromEntries(Array.from({ length: width }, (_, x) => [`${x},0`, { asset: 'stone' }]));
    const layers: SceneDoc['layers'] = { ...doc.layers, floor: { kind: 'tiles', order: 0, tiles } };
    const url = `/editor/scenes/${doc.scene}/revisions`;
    const { rev } = await send<SceneHead>('POST', url, { baseRev, doc: { ...doc, layers } });
    await decide(doc.scene, rev, decided);
    return { scene: doc.scene, rev };
  };
  return {
    ...{ deps, send, decide, paint },
    /** The host makes a build of the game, by hand or for a finished task. */
    async build([sha, checkId]: readonly [string, string] = [SHA, CHECK_ID], editorCategories = [map]) {
      const files = builtFiles();
      writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...manifest(), editorCategories }));
      const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
      const row = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
      const result = await publishArchive(deps, row, sha, archive, undefined, checkId);
      if (result.state !== 'done') throw new Error(result.reason);
      return result.buildId;
    },
    /** What the publish step says about scenes. */
    waiting: async (build: string) =>
      (await send<{ scenesWaiting?: unknown }>('GET', `/publish-preview?buildId=${build}`)).scenesWaiting,
    /** The scenes the game gets when somebody plays this build. */
    async plays(user: string, build: string) {
      const { scenes } = await send<{ scenes: Saved[] }>('GET', `/scenes?build=${build}`, undefined, user);
      return scenes.map(({ scene, rev }) => ({ scene, rev }));
    },
    publish: async (build: string) => expect((await publish(app, build as typeof ids.build)).status).toBe(201),
  };
}

it('says when a painted scene is not in the build, which other players then do not get', async () => {
  const { build, paint, plays, publish, waiting } = await game();
  const first = await build();
  expect(await waiting(first)).toBeUndefined();

  const hall = await paint(2);
  expect(await waiting(first)).toBe(true);
  await publish(first);
  /* The creator gets his newest scenes in every build, so he can't see that they are missing for others. */
  expect(await plays(ids.user, first)).toEqual([hall]);
  expect(await plays(PLAYER.id, first)).toEqual([]);

  const next = await build(NEXT);
  expect(await waiting(next)).toBeUndefined();
  await publish(next);
  expect(await plays(PLAYER.id, next)).toEqual([hall]);
});

/** What the publish step says when something changes after a build that holds the creator's scene. */
async function after(change: Change) {
  const world = await game();
  const hall = await world.paint(2, { fields: { chance: 35 } });
  const build = await world.build();
  expect(await world.waiting(build)).toBeUndefined();
  await change(world, hall);
  return world.waiting(build);
}

it.each<[string, Change]>([
  ['he paints another scene', ({ paint }) => paint(1)],
  ['he paints on in the scene', ({ paint }, { scene }) => paint(3, {}, scene)],
  ['the scene gets another value', ({ decide }, { scene, rev }) => decide(scene, rev, { fields: { chance: 60 } })],
])('says so when %s after the build', async (_name, change) => {
  expect(await after(change)).toBe(true);
});

it.each<[string, Change]>([
  ['the scene gets another name', ({ send }, { scene }) => send('PATCH', `/editor/scenes/${scene}`, { name: 'Crypt' })],
  ['the scene leaves the pool', ({ decide }, { scene, rev }) => decide(scene, rev, { inPool: false })],
  ['the scene is deleted', ({ send }, { scene }) => send('PATCH', `/editor/scenes/${scene}`, { deleted: true })],
  ['another scene is a draft', ({ paint }) => paint(1, { inPool: false })],
  ['another scene is not checked yet', ({ paint }) => paint(1, { checked: false })],
  ['the game refuses another scene', ({ paint }) => paint(1, { refused: 'door not connected' })],
])('says nothing when %s', async (_name, change) => {
  expect(await after(change)).toBeUndefined();
});

it('says nothing for a game without a pool of scenes, whose builds never take one', async () => {
  const { build, paint, waiting } = await game();
  const first = await build([SHA, CHECK_ID], []);
  await paint(2);
  expect(await waiting(first)).toBeUndefined();
});

it('still previews the release when the scenes of the build cannot be read', async () => {
  const { build, deps, paint, waiting } = await game();
  await paint(2);
  const first = await build();
  writeFileSync(join(deps.config.gamesRoot, ids.game, first, 'scene-pool.v1.json'), 'broken');
  expect(await waiting(first)).toBeUndefined();
  expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'release.scenes_waiting_unavailable' }));
});
