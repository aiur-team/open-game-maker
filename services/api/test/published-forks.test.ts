import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { applyBundle, PromotionBundle } from '../src/promotions/bundle.js';
import { applyListing } from '../src/promotions/listing.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { player, world } from './promotions-world.js';
import { ids } from './release-fixtures.js';

// #5279: a player on the public address read "Forks unavailable" for every game, because only the studio answered.

type Game = Awaited<ReturnType<typeof world>>;
type Answer = {
  gameTitle: string;
  forkedFrom: unknown;
  forkReleaseId: unknown;
  forkRefusal: unknown;
  canOffer: boolean;
  offers: unknown[];
  history: { live: boolean }[];
  forks: { id: string; title: string; canPlay: boolean; baseVersion: string | null; publiclyVisible: boolean }[];
};

const forksOf = async ({ app }: Game, id: string, user = player.userId) => {
  const answer = await app.request(`/api/v1/games/${id}/forks`, { headers: asUser(user) });
  // The app shows an answer only when these fit who is signed in (`ForksTool.tsx`).
  expect(answer.headers.get('x-ogm-user-id')).toBe(user);
  expect(answer.headers.get('x-ogm-capability')).toBeTruthy();
  expect(answer.headers.get('x-ogm-platform-role')).toBeTruthy();
  return { status: answer.status, body: (await answer.json()) as Answer };
};

/** A copy of the castle game's first version with a live version of its own, as its promotion brings it to prod. */
async function promoteCopy(game: Game, id: string, row: Partial<PromotionBundle['game']> = {}) {
  const bundle = await game.bundleOf(game.v1);
  const own = JSON.stringify({ ...bundle, card: undefined, inputCheck: undefined })
    .replaceAll(ids.game, id)
    .replaceAll(bundle.release.id, `${id}-release`)
    .replaceAll(bundle.snapshot.id, `${id}-snapshot`)
    .replaceAll(bundle.release.gitTag, `${id}-tag`)
    .replaceAll(bundle.build.id, `${id}-build`);
  const copy = PromotionBundle.parse(
    JSON.parse(bundle.branches.reduce((text, { id: branch }) => text.replaceAll(branch, `${id}-${branch}`), own)),
  );
  const from = { forkedFromGameId: ids.game, forkedFromReleaseId: bundle.release.id };
  applyBundle(
    game.prod.db,
    { ...copy, game: { ...copy.game, title: id, slug: id, githubPath: `games/${id}`, ...from, ...row } },
    new Date(),
  );
}

it('shows a player the published copies of a game, without the studio', async () => {
  const game = await world();
  await game.promote(game.v1);
  await promoteCopy(game, 'g-snow-castle');
  await promoteCopy(game, 'g-hidden-castle', { visibility: 'private' });

  const { status, body } = await forksOf(game, ids.game);
  expect(status).toBe(200);
  expect(body.history).toMatchObject([{ live: true }]);
  expect(body.forks).toMatchObject([
    { id: 'g-snow-castle', canPlay: true, publiclyVisible: true, baseVersion: game.v1.version },
  ]);
  expect((await forksOf(game, 'g-snow-castle')).body.forkedFrom).toMatchObject({ id: ids.game });
  expect((await forksOf(game, 'g-hidden-castle')).status).toBe(404);
});

it('shows a copy whose base version never came to prod, without naming that version', async () => {
  const game = await world();
  await game.promote(game.v2);
  await promoteCopy(game, 'g-snow-castle');
  expect((await forksOf(game, ids.game)).body.forks).toMatchObject([{ id: 'g-snow-castle', baseVersion: null }]);
});

it('lets a copy without a version for players stay unseen', async () => {
  const game = await world();
  await game.promote(game.v1);
  const row = game.prod.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const copy = { ...row, id: 'g-draft', slug: 'g-draft', githubPath: 'games/g-draft', forkedFromGameId: ids.game };
  for (const own of [{}, { ownerId: player.userId }])
    applyListing(game.prod.db, {
      games: [{ ...copy, ...own, forkedFromReleaseId: 'r', releaseState: 'coming_soon' }],
      cards: {},
    });
  expect((await forksOf(game, ids.game)).body.forks).toEqual([]);
});

it('offers nobody what only the studio can do: copying a game and sending changes back', async () => {
  const game = await world();
  await game.promote(game.v1);
  await promoteCopy(game, 'g-snow-castle');
  const maker: TestUser = { ...player, userId: 'u-maker', email: 'maker@example.test', capability: 'creator' };
  installUsers(game.prod, [maker]);
  game.prod.db.update(schema.games).set({ ownerId: maker.userId }).where(eq(schema.games.id, 'g-snow-castle')).run();
  const { status, body } = await forksOf(game, 'g-snow-castle', maker.userId);
  expect(status).toBe(200);
  expect(body).toMatchObject({ forkReleaseId: null, forkRefusal: null, canOffer: false, offers: [] });
});
