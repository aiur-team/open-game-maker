import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SceneDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene, emptyScene } from '@ogm/design-log';

import { ids } from './budget/fixture.js';
import { installUsers, makeDeps, type TestUser } from './helpers.js';

export const roots: string[] = [];
export function cleanupSceneRoots(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

const user = (userId: string, displayName: string): TestUser => ({
  kind: 'user',
  userId,
  email: `${userId}@example.test`,
  displayName,
  platformRole: 'none',
  capability: 'creator',
});

export const CHEST = 't3:dusk-helm/sprites/chest';
export const GROUND = 't3:dusk-helm/sprites/ground';

export function cave(): SceneDoc {
  return {
    ...emptyScene('dusk-helm', 'goblin-cave', 'smallscaleint'),
    bounds: { width: 4, height: 4 },
    layers: {
      floor: { kind: 'tiles', order: 0, tiles: { '0,0': { asset: GROUND, facing: 'E' } } },
      decor: { kind: 'tiles', order: 2, tiles: { '1,1': { asset: CHEST, facing: 'E' } } },
    },
  };
}

/** A checkout holding the cave as an agent left it in the repository (rev 1), and a lock with one iso sprite. */
export function checkout() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-scenes-'));
  roots.push(root);
  const game = join(root, 'games', 'dusk-helm');
  mkdirSync(join(game, 'scenes'), { recursive: true });
  const first = commitScene({
    head: { rev: 0, doc: emptyScene('dusk-helm', 'goblin-cave', 'smallscaleint') },
    log: [],
    doc: cave(),
    baseRev: 0,
    author: 'agent:1208',
    source: 'cli',
    label: 'convert',
    now: new Date('2026-11-22T00:00:00Z'),
  });
  if (!first.ok || !first.revision) throw new Error('fixture');
  writeFileSync(join(game, 'scenes', 'goblin-cave.scene.json'), JSON.stringify(first.head));
  writeFileSync(join(game, 'scenes', 'goblin-cave.revs.jsonl'), `${JSON.stringify(first.revision)}\n`);
  const sha = 'a'.repeat(64);
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'isometric-2d',
      pov: 'iso',
      assets: [
        {
          id: CHEST,
          path: 'Chest A1_E.png',
          source: 'vendored',
          sha256: sha,
          files: [{ path: 'Chest A1_N.png', sha256: 'b'.repeat(64) }],
          license: 'fixture',
          rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
          added: '2026-11-01',
          meta: { sprite: { drawn_view: 'iso', facings: { E: 'Chest A1_E.png', N: 'Chest A1_N.png' } } },
        },
        {
          id: GROUND,
          path: 'ground.png',
          source: 'vendored',
          sha256: 'c'.repeat(64),
          license: 'fixture',
          rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
          added: '2026-11-01',
        },
        {
          id: 't3:dusk-helm/sprites/unused',
          path: 'unused.png',
          source: 'vendored',
          sha256: 'd'.repeat(64),
          license: 'fixture',
          rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
          added: '2026-11-01',
        },
      ],
    }),
  );
  return { root, game };
}

export function setup(root: string) {
  const deps = makeDeps();
  installUsers(deps, [user(ids.creator, 'Kevin'), user(ids.other, 'Someone')]);
  const now = '2026-11-01T00:00:00.000Z';
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.creator,
      slug: 'dusk-helm',
      githubPath: 'games/dusk-helm',
      title: 'Dusk Helm',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'dusk-helm',
      repo: 'instance/games',
      checkoutPath: root,
      unit: 'dusk-helm.service',
      envFile: '/dusk-helm.env',
      port: 34568,
      status: 'idle',
      createdAt: now,
    })
    .run();
  return deps;
}

export const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});
