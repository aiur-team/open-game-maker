import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneEntry, ScenePool } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { blankScene, readSceneHead, writeScene } from '../src/scenes/store.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { player, world } from './promotions-world.js';
import { ids, publish } from './release-fixtures.js';

// #3681: prod has no build folders and no drafts, and players still get the scenes a creator put in the game.

type Game = Awaited<ReturnType<typeof world>>;
type Version = Game['v1'];
const at = `/api/v1/games/${ids.game}`;
const fields = { type: 'room', floors: [1, 9], chance: 35 };
const entry = (scene: string, rev: number, game = 'castle-game'): ScenePool['scenes'][number] => ({
  rev,
  doc: blankScene(game, scene),
  fields,
});
const listed = ({ rev, doc }: ScenePool['scenes'][number]) => ({ scene: doc.scene, rev, hash: sha256Canonical(doc) });

/** What publishing leaves in a build's folder on the studio (`builds/scene-pool.test.ts`). */
function pack({ studio }: Game, { buildId }: Version, scenes: ScenePool['scenes']) {
  const file = join(studio.config.gamesRoot, ids.game, buildId, 'scene-pool.v1.json');
  writeFileSync(file, JSON.stringify({ version: 1, scenes }));
}

const list = ({ app }: Game, { buildId }: Version, who: Record<string, string> = asUser(player.userId)) =>
  app.request(`${at}/scenes?build=${buildId}&fields=1`, { headers: who });
const scenesOf = async (answer: Response) => ((await answer.json()) as { scenes: SceneEntry[] }).scenes;
const read = ({ app }: Game, { buildId }: Version, ref: { scene: string; rev: number; hash: string }, who = {}) =>
  app.request(`${at}/scenes/${ref.scene}?build=${buildId}&rev=${ref.rev}&hash=${ref.hash}`, {
    headers: { ...asUser(player.userId), ...who },
  });

/** A session, because a grant names the one it was issued in. */
function signIn({ prod }: Game) {
  const now = new Date();
  const { userId, email } = player;
  const dates = { createdAt: now, updatedAt: now };
  prod.db
    .insert(schema.user)
    .values({ id: userId, email: email!, name: 'Player', emailVerified: true, ...dates })
    .onConflictDoNothing()
    .run();
  const expiresAt = new Date(Date.now() + 3_600_000);
  prod.db
    .insert(schema.session)
    .values({ id: 'session-player', userId, token: 'player-token', expiresAt, ...dates })
    .run();
}

describe("a creator's scenes on prod", () => {
  it('gives a player the scenes of the version they play, and never a draft', async () => {
    const game = await world();
    const room = entry('goblin-room', 3);
    pack(game, game.v1, [room]);
    expect((await game.promote(game.v1)).status).toBe(201);
    /* Prod's database began as a copy of the studio's, so it can hold drafts too. */
    writeScene(game.prod.db, ids.game, {
      doc: { ...blankScene('castle-game', 'draft-room'), bounds: { width: 5, height: 5 } },
      ...{ baseRev: 0, author: 'creator', source: 'editor', label: '', now: new Date() },
    });

    const answer = await list(game, game.v1);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(await scenesOf(answer)).toEqual([{ ...listed(room), fields }]);
    const head = await read(game, game.v1, listed(room));
    expect(await head.json()).toEqual({ head: { rev: room.rev, doc: room.doc } });

    const draft = readSceneHead(game.prod.db, ids.game, 'draft-room')!;
    expect((await read(game, game.v1, listed(draft))).status).toBe(404);
    expect((await read(game, game.v1, { ...listed(room), rev: 4 })).status).toBe(409);
    // A version that is not live is no way around it.
    expect((await list(game, game.v2)).status).toBe(404);
    expect((await game.app.request(`${at}/editor/scenes`, { headers: asUser(player.userId) })).status).toBe(404);
  });

  it('follows the live version, forward and back', async () => {
    const game = await world();
    const [first, second] = [entry('first-room', 1), entry('second-room', 2)];
    pack(game, game.v1, [first]);
    pack(game, game.v2, [second]);
    await game.promote(game.v1);
    await game.promote(game.v2);
    expect(await scenesOf(await list(game, game.v2))).toMatchObject([listed(second)]);
    // Back without the studio.
    expect((await game.send(game.v1, undefined)).status).toBe(201);
    expect(await scenesOf(await list(game, game.v1))).toMatchObject([listed(first)]);
    expect((await list(game, game.v2)).status).toBe(404);
  });

  it('keeps the scenes of a game that is running when a newer version comes', async () => {
    const game = await world();
    const first = entry('first-room', 1);
    pack(game, game.v1, [first]);
    await game.promote(game.v1);
    signIn(game);
    game.prod.registry.principalResolvers.unshift(async (c) =>
      c.req.header('authorization') === 'Bearer player-token' ? (player as never) : null,
    );
    const session = { authorization: 'Bearer player-token' };
    const access = await game.app.request(`${at}/scene-access?build=${game.v1.buildId}`, { headers: session });
    expect(access.status).toBe(200);
    const { grant } = (await access.json()) as { grant: string };
    await game.promote(game.v2);

    expect((await list(game, game.v1)).status).toBe(404);
    const held = { ...session, 'x-ogm-scene-grant': grant };
    expect(await scenesOf(await list(game, game.v1, held))).toMatchObject([listed(first)]);
    expect((await read(game, game.v1, listed(first), held)).status).toBe(200);
  });

  it('has an empty pool for a game without scenes, and says so when one cannot be read', async () => {
    const game = await world();
    await game.promote(game.v1);
    expect(await scenesOf(await list(game, game.v1))).toEqual([]);
    const bundle = await game.bundleOf(game.v2);
    expect((await game.send(game.v2, { ...bundle, scenes: '{"version":9}' })).status).toBe(201);
    expect((await list(game, game.v2)).status).toBe(503);
    expect(game.prod.lines).toContainEqual(expect.objectContaining({ event: 'published_scenes_unreadable' }));
  });

  it('gives a copied or renamed game its scenes, which still carry the old address', async () => {
    const game = await world();
    const old = entry('old-room', 1, 'first-address');
    pack(game, game.v1, [old]);
    await game.promote(game.v1);
    expect(await scenesOf(await list(game, game.v1))).toMatchObject([listed(old)]);
  });

  it('gives nobody scenes of a game they may not play', async () => {
    const game = await world();
    pack(game, game.v1, [entry('goblin-room', 3)]);
    await game.promote(game.v1);
    const stranger: TestUser = { ...player, userId: 'u-stranger', email: 'stranger@example.test' };
    installUsers(game.prod, [stranger]);
    const { games } = schema;
    game.prod.db.update(games).set({ visibility: 'private' }).where(eq(games.id, ids.game)).run();
    for (const path of [`scenes?build=${game.v1.buildId}`, `scene-access?build=${game.v1.buildId}`]) {
      expect((await game.app.request(`${at}/${path}`)).status).toBe(401);
      expect((await game.app.request(`${at}/${path}`, { headers: asUser(stranger.userId) })).status).toBe(404);
    }
  });
});

it('gives the scenes of the release, also of two that share a build', async () => {
  const game = await world();
  const [packed, first, second] = [entry('hall', 1), entry('hall', 2), entry('hall', 3)];
  pack(game, game.v1, [packed]);
  /** Publishes v1's build once more, with these scenes as the release's own (`release-scenes.test.ts`). */
  const release = async (scene: ScenePool['scenes'][number]) => {
    const { id, version } = (await (await publish(game.studioApp, game.v1.buildId)).json()) as Record<string, string>;
    const poolJson = JSON.stringify({ version: 1, scenes: [scene] });
    game.studio.db.insert(schema.releaseScenePools).values({ releaseId: id!, poolJson, sha256: 'scenes' }).run();
    const promoted = { ...game.v1, version: version! };
    expect((await game.promote(promoted)).status).toBe(201);
    return promoted;
  };
  await release(first);
  expect(await scenesOf(await list(game, game.v1))).toMatchObject([listed(first)]);
  await release(second);
  expect(await scenesOf(await list(game, game.v1))).toMatchObject([listed(second)]);
  // A match that began on the release before still gets its own.
  expect((await read(game, game.v1, listed(first))).status).toBe(200);
  // Nobody here ever had the one in the build's file.
  expect((await read(game, game.v1, listed(packed))).status).toBe(409);
});
