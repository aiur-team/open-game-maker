import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import type { Db } from '@ogm/db';
import { schema } from '@ogm/db';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import { prepared } from '../app/prepared.js';
import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { gameFolder } from '@ogm/contracts';
import { assignSlug } from './slug.js';
import { GameProvisioningOutcomeUnknown, provisioningFailure } from './provision-failure.js';
import { giveAgentAccess } from '../game-imports/agent-access.js';
import { importedFrom } from '../game-imports/origin.js';
import { installStarterBuild } from './starter-build.js';
import { isMarkedCreating, pendingCreationStep, wizardStillFinishing } from '../game-creation/steps.js';
import type { Actor } from '@ogm/policy';
import { sessionDisplayName } from '../auth/principal.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { gameAccesses } from './access-batch.js';
import { memberGames } from './member-games.js';
import { livePromotion, promotionResponse } from '../promotions/store.js';

export type GameRow = typeof schema.games.$inferSelect;

export function gameCreatorName(db: Db, game: GameRow): string {
  if (game.creatorName) return game.creatorName;
  const owner = db
    .select({ name: schema.user.name, email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, game.ownerId))
    .get();
  return owner ? sessionDisplayName(owner.name, owner.email) : 'Player';
}

export function gameCreatorNames(db: Db, games: GameRow[]): Map<string, string> {
  const ownerIds = [...new Set(games.filter((game) => !game.creatorName).map((game) => game.ownerId))];
  const owners = ownerIds.length
    ? db
        .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
        .from(schema.user)
        .where(inArray(schema.user.id, ownerIds))
        .all()
    : [];
  const names = new Map(owners.map((owner) => [owner.id, sessionDisplayName(owner.name, owner.email)]));
  return new Map(games.map((game) => [game.id, game.creatorName || names.get(game.ownerId) || 'Player']));
}

export { GameProvisioningOutcomeUnknown } from './provision-failure.js';

// A New Game that stopped after its repository step (draft never completed, or its build never filed) reads as failed
// once its wizard has had time to finish, so its owner can resume it.
function creationStatus(game: GameRow, db: Db): 'creating' | 'failed' | 'ready' {
  if (isGameProvisioning(game.id) || isMarkedCreating(game.id)) return 'creating';
  if (game.repoUrl === null) return 'failed';
  if (pendingCreationStep(db, game) === null) return 'ready';
  return wizardStillFinishing(game) ? 'creating' : 'failed';
}

export function gameResponse(game: GameRow, db: Db) {
  return {
    id: game.id,
    ownerId: game.ownerId,
    title: game.title,
    slug: game.slug,
    visibility: game.visibility,
    releaseState: game.releaseState,
    repoVisibility: game.repoVisibility,
    repo:
      game.githubOwner && game.githubRepo && game.repoUrl
        ? { owner: game.githubOwner, name: game.githubRepo, url: game.repoUrl }
        : null,
    createdAt: game.createdAt,
    delistedAt: game.delistedAt,
    demo: game.demo,
    creationStatus: creationStatus(game, db),
    ...liveVersion(db, game.id),
  };
}

// The version prod serves, once one has been promoted (#3321).
function liveVersion(db: Db, gameId: string) {
  const live = livePromotion(db, gameId);
  return live ? { liveVersion: promotionResponse(live) } : {};
}

const gameQuery = prepared((db: Db) =>
  db
    .select()
    .from(schema.games)
    .where(eq(schema.games.id, sql.placeholder('gameId')))
    .prepare(),
);

export const gameRow = (db: Db, gameId: string): GameRow | undefined => gameQuery(db).get({ gameId });

export function findGame(db: Db, id: string): GameRow {
  const game = gameRow(db, id);
  if (!game) throw new HttpError(404, 'game_not_found');
  return game;
}

// A build daemon is keyed by the game's slug, so routes that hold a job's game id resolve the daemon through this.
// Null means the game predates slugs or was never given one; its daemon cannot exist either.
export function gameSlugFor(db: Db, gameId: string): string | null {
  const row = db.select({ slug: schema.games.slug }).from(schema.games).where(eq(schema.games.id, gameId)).get();
  return row?.slug ?? null;
}

export type Owned = Pick<GameRow, 'id' | 'ownerId'>;

/** Further owners (#5063), each only while the allow list has them as a maker or an administrator. */
const furtherOwners = (db: Db) => {
  const { allowedUsers, gameOwners, user } = schema;
  const allowed = and(eq(allowedUsers.email, sql`lower(${user.email})`), ne(allowedUsers.role, 'player'));
  return db
    .select({ gameId: gameOwners.gameId, userId: user.id, name: user.name, email: user.email })
    .from(gameOwners)
    .innerJoin(user, eq(user.id, gameOwners.userId))
    .innerJoin(allowedUsers, allowed)
    .orderBy(gameOwners.addedAt, gameOwners.userId)
    .$dynamic();
};
const furtherOfUser = prepared((db: Db) =>
  furtherOwners(db)
    .where(eq(schema.gameOwners.userId, sql.placeholder('userId')))
    .prepare(),
);
const furtherOfGame = prepared((db: Db) =>
  furtherOwners(db)
    .where(eq(schema.gameOwners.gameId, sql.placeholder('gameId')))
    .prepare(),
);
const furtherGames = (db: Db, userId: string): string[] =>
  furtherOfUser(db)
    .all({ userId })
    .map(({ gameId }) => gameId);

/** The accounts that own the game, its main owner first. */
export const ownerIds = (db: Db, game: Owned): string[] => [
  ...new Set([
    game.ownerId,
    ...furtherOfGame(db)
      .all({ gameId: game.id })
      .map(({ userId }) => userId),
  ]),
];

/** Who a game's page names: its creator, and everyone who owns it with the main owner first. */
export function ownerNames(db: Db, game: GameRow) {
  const creatorName = gameCreatorName(db, game);
  const further = furtherOfGame(db)
    .all({ gameId: game.id })
    .filter(({ userId }) => userId !== game.ownerId)
    .map(({ userId, name, email }) => ({ userId, name: sessionDisplayName(name, email) }));
  return { creatorName, owners: [{ userId: game.ownerId, name: creatorName }, ...further] };
}

/** Whether this account is an owner of the game. Every question of what an owner may do is asked here. */
export const isOwner = (db: Db, game: Owned, userId: string): boolean => ownerCheck(db, userId)(game);

/** The same for many games in one request: reads the account's further games once, when it has to. */
export function ownerCheck(db: Db, userId: string): (game: Owned) => boolean {
  let further: string[] | undefined;
  return (game) => game.ownerId === userId || (further ??= furtherGames(db, userId)).includes(game.id);
}

/** The owner to ask the policy about: the account itself when it is one. */
export const ownerFor = (db: Db, game: Owned, userId: string, owns = ownerCheck(db, userId)): string =>
  owns(game) ? userId : game.ownerId;

export const isAdmin = (actor: Actor) => actor.platformRole === 'admin' || actor.platformRole === 'maintainer';

// A test game (one a QA account made, flagged by the `games_test_flag` trigger) exists for its owner, administrators and
// other test accounts only. This opens nothing by itself: the game's access list and visibility still decide (#5222).
export function mayReachTestGame(db: Db, game: Pick<GameRow, 'id' | 'test' | 'ownerId'>, actor: Actor): boolean {
  return (
    !game.test ||
    isOwner(db, game, actor.userId) ||
    isAdmin(actor) ||
    actor.platformRole === 'qa' ||
    isQaUser(db, actor.userId)
  );
}

// The game as the caller may reach it: every account reaches a listed game; a private one needs ownership, admin or
// per-game access; a delisted one only its owner and admin. Access is per game (core#2270). A game the caller
// cannot reach answers 404; a listed coming soon card is reachable and play stays gated by policy.
export function findVisibleGame(db: Db, id: string, actor: Actor): GameRow {
  const game = findGame(db, id);
  if (!mayReachTestGame(db, game, actor)) throw new HttpError(404, 'game_not_found');
  if (actor.platformRole === 'qa' && game.delistedAt === null) return game;
  if (isOwner(db, game, actor.userId) || isAdmin(actor)) return game;
  const access = getGameAccess(db, id, actor.userId);
  if (access === 'hide') throw new HttpError(403, 'game_hidden');
  if (game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
  if (game.visibility === 'listed' || access === 'play' || access === 'edit' || hasGameGrant(db, id, actor.userId))
    return game;
  throw new HttpError(404, 'game_not_found');
}

export function requireGameVisibility(db: Db, game: GameRow, actor: Actor): void {
  const delisted = game.delistedAt !== null && !isOwner(db, game, actor.userId) && !isAdmin(actor);
  if (!mayReachTestGame(db, game, actor) || delisted) throw new HttpError(404, 'game_not_found');
}

// Whether a list built for the caller may name the game: a test game shows only to its owner and other test accounts.
// An administrator reaches one by id but never finds it in a list (#2950), the test administrator included: the
// post-deploy check reads that account's lists as the creator's.
export function listsGame(db: Db, actor: Actor) {
  let tester: boolean | undefined;
  return (game: Owned & { test: boolean }): boolean =>
    !game.test ||
    isOwner(db, game, actor.userId) ||
    (!isAdmin(actor) && (tester ??= actor.platformRole === 'qa' || isQaUser(db, actor.userId)));
}

// Every listed-in-review game for a platform review administrator.
export function reviewGames(db: Db, actor: Actor) {
  const { id, title, ownerId, slug, test } = schema.games;
  return db
    .select({ id, title, ownerId, slug, test })
    .from(schema.games)
    .where(isNull(schema.games.delistedAt))
    .all()
    .filter(listsGame(db, actor))
    .map(({ id, title, ownerId, slug }) => ({ id, title, ownerId, slug }));
}

export const undelistedGames = (db: Db): GameRow[] =>
  db.select().from(schema.games).where(isNull(schema.games.delistedAt)).all();

// The games list for any account: every listed game (coming soon cards included), the caller's own games and games they
// were given access to; an admin sees every game. Delisted games, games hidden from the caller and other accounts'
// test games are left out.
export function listGames(db: Db, actor: Actor, access = gameAccesses(db, actor.userId)): GameRow[] {
  const owns = ownerCheck(db, actor.userId);
  const visibleIds = [...access].filter(([, value]) => value !== 'hide').map(([id]) => id);
  return db
    .select()
    .from(schema.games)
    .where(
      and(
        isNull(schema.games.delistedAt),
        isAdmin(actor)
          ? undefined
          : or(
              eq(schema.games.visibility, 'listed'),
              eq(schema.games.ownerId, actor.userId),
              inArray(schema.games.id, furtherGames(db, actor.userId)),
              inArray(schema.games.id, visibleIds),
              inArray(
                schema.games.id,
                db
                  .select({ id: schema.gameEarlyAccess.gameId })
                  .from(schema.gameEarlyAccess)
                  .where(eq(schema.gameEarlyAccess.userId, actor.userId)),
              ),
              inArray(schema.games.id, memberGames()),
              inArray(
                schema.games.id,
                db
                  .select({ id: schema.gameGrants.gameId })
                  .from(schema.gameGrants)
                  .where(eq(schema.gameGrants.userId, actor.userId)),
              ),
            ),
      ),
    )
    .all()
    .filter(listsGame(db, actor))
    .filter((game) => owns(game) || isAdmin(actor) || access.get(game.id) !== 'hide');
}

export function hasGameGrant(db: Db, gameId: string, userId: string): boolean {
  return (
    memberGames().includes(gameId) ||
    Boolean(
      db
        .select({ gameId: schema.gameGrants.gameId })
        .from(schema.gameGrants)
        .where(and(eq(schema.gameGrants.gameId, gameId), eq(schema.gameGrants.userId, userId)))
        .get(),
    ) ||
    Boolean(
      db
        .select({ gameId: schema.gameEarlyAccess.gameId })
        .from(schema.gameEarlyAccess)
        .where(and(eq(schema.gameEarlyAccess.gameId, gameId), eq(schema.gameEarlyAccess.userId, userId)))
        .get(),
    )
  );
}

const accessQuery = prepared((db: Db) =>
  db
    .select({ access: schema.gameAccess.access })
    .from(schema.gameAccess)
    .innerJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.gameAccess.email}`)
    .where(and(eq(schema.gameAccess.gameId, sql.placeholder('gameId')), eq(schema.user.id, sql.placeholder('userId'))))
    .prepare(),
);

export function getGameAccess(db: Db, gameId: string, userId: string): 'hide' | 'play' | 'edit' | undefined {
  return accessQuery(db).get({ gameId, userId })?.access;
}

export function createGameRow(
  db: Db,
  input: {
    ownerId: string;
    title: string;
    newGameLogo?: NonNullable<GameRow['newGameLogo']>;
    repoVisibility: 'public' | 'private';
    repository?: { owner: string; name: string };
  },
): GameRow {
  const id = `g_${randomUUID()}`;
  const slug = assignSlug(db, input.title);
  const row: typeof schema.games.$inferInsert = {
    id,
    ownerId: input.ownerId,
    title: input.title,
    newGameLogo: input.newGameLogo,
    slug,
    // The registry records the folder the game's files live in. It stays fixed when the title (and slug) changes, so a
    // rename never moves the game's history.
    githubPath: gameFolder(slug),
    githubOwner: input.repository?.owner,
    githubRepo: input.repository?.name,
    visibility: 'private',
    repoVisibility: input.repoVisibility,
    createdAt: new Date().toISOString(),
  };
  db.transaction((tx) => {
    tx.insert(schema.games).values(row).run();
    // An invitation shown as hidden must stay hidden when the recipient signs in,
    // including when this game was created after the invitation.
    tx.run(sql`INSERT OR IGNORE INTO game_access (game_id, email, access, updated_by, updated_at)
      SELECT ${id}, a.email, 'hide', 'system', ${row.createdAt} FROM allowed_users a
      WHERE a.role != 'player' AND NOT EXISTS (SELECT 1 FROM user u WHERE lower(u.email) = a.email)`);
  });
  return findGame(db, row.id);
}

const provisioningGames = new Map<string, number>();

export function isGameProvisioning(id: string): boolean {
  return provisioningGames.has(id);
}

export async function provisionGame(deps: AppDeps, game: GameRow): Promise<GameRow> {
  if (game.repoUrl) return game;
  const provisioner = deps.registry.repoProvisioner;
  if (!provisioner) throw new HttpError(503, 'repo_provisioner_unavailable');
  const slug = game.slug;
  if (slug === null) throw new HttpError(409, 'game_slug_missing');

  // QA cleans up test games by their folder, and no repository can be deleted, so those stay in the shared one.
  const importFrom = importedFrom(deps.db, game.id);
  const ownRepository = importFrom !== undefined || (deps.config.newGameOwnRepository === true && !game.test);
  provisioningGames.set(game.id, (provisioningGames.get(game.id) ?? 0) + 1);
  try {
    const repo = await provisioner.provision({
      id: game.id,
      title: game.title,
      slug,
      visibility: game.repoVisibility,
      ...(ownRepository ? { ownRepository } : {}),
      ...(importFrom ? { importFrom } : {}),
    });
    try {
      deps.db
        .update(schema.games)
        .set({
          githubOwner: repo.owner,
          githubRepo: repo.repo,
          githubPath: repo.path,
          repoUrl: repo.url,
          ...(ownRepository ? { repoVisibility: 'private' as const } : {}),
        })
        .where(eq(schema.games.id, game.id))
        .run();
    } catch (error) {
      deps.log({ event: 'repo-provision-record-failed', gameId: game.id, error: (error as Error).name });
      throw new GameProvisioningOutcomeUnknown(game.id);
    }
    // An imported game is no template game: nobody can play it before its first build.
    if (importFrom) {
      await giveAgentAccess(deps, repo);
      return findGame(deps.db, game.id);
    }
    // The starter only makes the game playable sooner; the first agent build replaces it, so a failure never fails create.
    try {
      const template = /^game-(2d|3d|multiplayer)@1$/.exec(deps.config.gameTemplateRef);
      if (!template) throw new Error('starter_template_unknown');
      const source = fileURLToPath(new URL(`../../../../templates/game-${template[1]}/starter/dist/`, import.meta.url));
      await installStarterBuild(deps, game.id, repo.sha, source);
    } catch (error) {
      deps.log({ event: 'starter-build-failed', gameId: game.id, error: (error as Error).message });
    }
    return findGame(deps.db, game.id);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw provisioningFailure(deps, game.id, error);
  } finally {
    const remaining = (provisioningGames.get(game.id) ?? 1) - 1;
    if (remaining === 0) provisioningGames.delete(game.id);
    else provisioningGames.set(game.id, remaining);
  }
}
