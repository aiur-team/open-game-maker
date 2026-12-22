import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { authorizedPreview } from '../../src/artifacts/authorized-preview.js';
import { recordFileGrants } from '../../src/games/file-grants.js';
import { createPreview } from '../../src/previews/store.js';
import { builtFiles, ids, SHA, TICKET } from '../builds/fixtures.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'owner@example.test',
  displayName: 'Owner',
  platformRole: 'none',
  capability: 'creator',
};
const player: TestUser = { ...owner, userId: 'u_player', email: 'player@example.test', capability: 'player' };
const stranger: TestUser = { ...player, userId: 'u_stranger', email: 'stranger@example.test' };

const maker: TestUser = { ...player, userId: 'u_maker', email: 'maker@example.test', capability: 'creator' };

async function setup() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  seedAccounts(deps, [owner, player, stranger, maker]);
  /* The maker has no fresh agent sign-in: reading previews is play, not agent work. */
  deps.registry.principalResolvers.push(async (c) =>
    c.req.header('x-test-user') === maker.userId ? { ...maker, kind: 'user' as const } : null,
  );
  installUsers(deps, [owner, player, stranger]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: owner.userId,
      title: 'Private game',
      slug: 'private-game',
      visibility: 'private',
      repoVisibility: 'private',
      githubOwner: 'fixture',
      githubRepo: 'games',
      githubPath: 'games/private-game',
      createdAt: new Date().toISOString(),
    })
    .run();
  deps.registry.reviewHold = async () => false;
  const files = join(deps.config.gamesRoot, 'fixture');
  mkdirSync(files);
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(files), '.']);
  const { buildId } = await createPreview(deps, ids.game, TICKET, SHA, archive);
  const list = (userId: string) => app.request(`/api/v1/games/${ids.game}/previews`, { headers: asUser(userId) });
  const design = (userId: string) =>
    app.request(`/api/v1/games/${ids.game}/previews/${TICKET}/design?buildId=${buildId}`, { headers: asUser(userId) });
  const allow = (email: string) =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: ids.game, email, access: 'play', updatedBy: owner.userId, updatedAt: 'now' })
      .run();
  return { deps, buildId, list, design, allow };
}

// Kevin 2026-12-17: access is per-game play access, and previews show in the Versions menu to whoever may play.
it('lists, describes and serves a private game preview to a player with Play access only', async () => {
  const { deps, buildId, list, design, allow } = await setup();

  expect((await list(player.userId)).status).toBe(404);
  expect(await authorizedPreview(deps, player, ids.game, TICKET, buildId)).toBe(false);

  allow(player.email);
  const round = { id: 'round-1', gameId: ids.game, track: 'game', phase: 'build', category: 'gameplay' as const };
  const media = JSON.stringify([{ kind: 'build', ref: buildId }]);
  const at = new Date().toISOString();
  deps.db
    .insert(schema.reviewRounds)
    .values({ ...round, round: 1, ticket: TICKET, sha: SHA, media, question: 'Keep it?', postedAt: at })
    .run();
  const listed = await list(player.userId);
  expect(listed.status).toBe(200);
  const [shown] = ((await listed.json()) as { previews: Record<string, unknown>[] }).previews;
  expect(shown).toMatchObject({ buildId });
  /* The creator's review question stays with editors. */
  expect(shown).not.toHaveProperty('question');
  expect(shown).not.toHaveProperty('pendingMessage');
  const ownerList = (await (await list(owner.userId)).json()) as { previews: Record<string, unknown>[] };
  expect(ownerList.previews[0]).toMatchObject({ buildId, question: 'Keep it?' });
  expect((await design(player.userId)).status).toBe(200);
  expect(await authorizedPreview(deps, player, ids.game, TICKET, buildId)).toBe(true);

  expect((await list(stranger.userId)).status).toBe(404);
  expect((await design(stranger.userId)).status).toBe(404);
  expect(await authorizedPreview(deps, stranger, ids.game, TICKET, buildId)).toBe(false);

  /* A dismissed preview leaves the Versions list, so a player can no longer open it; its editor still can. */
  deps.db.insert(schema.previewDismissals).values({ buildId, gameId: ids.game, ticket: TICKET, dismissedAt: at }).run();
  expect((await design(player.userId)).status).toBe(404);
  expect(await authorizedPreview(deps, player, ids.game, TICKET, buildId)).toBe(false);
  expect(await authorizedPreview(deps, owner, ids.game, TICKET, buildId)).toBe(true);
});

it('lists previews to a maker who may play the game, without a fresh agent sign-in', async () => {
  const { list, allow } = await setup();
  expect((await list(maker.userId)).status).toBe(404);

  allow(maker.email);
  const listed = await list(maker.userId);
  expect(listed.status).toBe(200);
  const [shown] = ((await listed.json()) as { previews: Record<string, unknown>[] }).previews;
  expect(shown).not.toHaveProperty('sha');
  expect(shown).not.toHaveProperty('branchId');
});

it('opens no preview to players once a game that had host file grants is listed (#3732)', async () => {
  const { deps, buildId, list } = await setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  const opens = async (user: TestUser) => [
    ((await (await list(user.userId)).json()) as { previews: unknown[] }).previews.length,
    await authorizedPreview(deps, user, ids.game, TICKET, buildId),
  ];
  expect(await opens(stranger)).toEqual([1, true]);
  recordFileGrants(deps.db, ids.game);
  expect(await opens(stranger)).toEqual([0, false]);
  expect(await opens(owner)).toEqual([1, true]);
});
