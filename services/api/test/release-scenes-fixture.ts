import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneEntry, ScenePool } from '@ogm/contracts';
import { sha256Canonical } from '@ogm/design-log';
import { expect } from 'vitest';

import { packageScenePool } from '../src/scenes/packaged-pool.js';
import { decideScene, recordSceneCheck, type SceneDecision } from '../src/scenes/settings.js';
import { blankScene, readSceneHead, writeScene } from '../src/scenes/store.js';
import { asUser } from './helpers.js';
import { fixtureManifest, ids, publish } from './release-fixtures.js';
import { stranger, world } from './room-build-fixture.js';

const at = `/api/v1/games/${ids.game}`;
export const SLUG = 'castle-game';
const pool = { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Dungeon pool' } };
const editorCategories = [{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene', subcategories: [pool] }];
type Ref = { scene: string; rev: number; hash: string };

/** A listed game with a scene pool, released once, whose build brings `packed`. */
export async function game(packed?: ScenePool['scenes'], declared = true) {
  const { app, deps, source, clock } = await world();
  const doc = await source.load(ids.game, ids.build);
  const manifest = { ...fixtureManifest(), ...(declared ? { editorCategories } : {}) } as never;
  for (const build of [ids.build, ids.build2]) source.set(ids.game, build, doc, manifest);
  const file = join(deps.config.gamesRoot, ids.game, ids.build, 'scene-pool.v1.json');
  if (packed) writeFileSync(file, JSON.stringify({ version: 1, scenes: packed }));
  /** Saves the scene as its creator, and the game accepts it unless told otherwise. */
  const paint = (scene: string, decision: SceneDecision = {}, accepted = true): Ref => {
    const rev = readSceneHead(deps.db, ids.game, scene)?.rev ?? 0;
    writeScene(deps.db, ids.game, {
      doc: { ...blankScene(SLUG, scene), bounds: { width: rev + 1, height: 4 } },
      ...{ baseRev: rev, author: 'creator', source: 'editor', label: '', now: new Date() },
    });
    const { fields } = decideScene(deps.db, ids.game, scene, { inPool: true, ...decision });
    const head = readSceneHead(deps.db, ids.game, scene)!;
    if (accepted) recordSceneCheck(deps.db, ids.game, scene, { rev: head.rev, fields, refused: null });
    return { scene, rev: head.rev, hash: sha256Canonical(head.doc) };
  };
  /** Puts the finished scenes into the files of a build, as a publish on the host does. */
  const pack = async (build: string) => {
    const directory = join(deps.config.gamesRoot, ids.game, build);
    await packageScenePool(deps, ids.game, directory, manifest);
  };
  const release = async (build: string = ids.build) => {
    const answer = await publish(app, build);
    expect(answer.status).toBe(201);
    return (await answer.json()) as { id: string; version: string };
  };
  const rollback = async (releaseId: string) => {
    const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
    const body = JSON.stringify({ releaseId });
    expect((await app.request(`${at}/rollback`, { method: 'POST', headers, body })).status).toBe(201);
  };
  const as = (grant?: string) => ({
    headers: { ...asUser(stranger.userId), ...(grant ? { 'x-ogm-scene-grant': grant } : {}) },
  });
  const played = async (grant?: string, build: string = ids.build) => {
    const answer = await app.request(`${at}/scenes?build=${build}&fields=1`, as(grant));
    expect(answer.status).toBe(200);
    const { scenes } = (await answer.json()) as { scenes: SceneEntry[] };
    return scenes.sort((left, right) => left.scene.localeCompare(right.scene));
  };
  const read = (ref: Ref, grant?: string) =>
    app.request(`${at}/scenes/${ref.scene}?build=${ids.build}&rev=${ref.rev}&hash=${ref.hash}`, as(grant));
  return { app, deps, clock, file, paint, pack, release, rollback, played, read };
}
