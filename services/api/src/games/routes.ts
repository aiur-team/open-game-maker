import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, count, eq, inArray, lt, sql } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { publicResourceRoot } from '../app/browser-origins.js';
import { HttpError } from '../app/errors.js';
import { budgetAudience, refusalView } from '../budget/audience.js';
import { sameSecret } from '../app/internal-auth.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import {
  createGameRow,
  findGame,
  findVisibleGame,
  gameResponse,
  gameCreatorName,
  gameCreatorNames,
  hasGameGrant,
  getGameAccess,
  isGameProvisioning,
  listGames,
} from './games.js';
import { gameMedia, gameMediaBuilds, withWizardLogo } from './media.js';
import { mainTrailer, mainTrailers } from './main-trailer.js';
import { directCardJson, directCardMedia } from '../artifacts/card-media.js';
import { authorizedGameById } from './authorize.js';
import { gameStats } from './stats.js';
import { assertGameListable, listedGameResponse } from './listing.js';
import { assignSlug, findGameBySlugOrId } from './slug.js';
import { CommitServiceRepoProvisioner } from './repo-provisioner.js';
import { attachDraftAtCreate, draftGame } from '../game-creation/steps.js';
import { provisionWithRetry } from '../game-creation/resume.js';
import { readQaState } from '../qa/state.js';
import { budgetDefaults } from '../budget/accounts.js';
import { getBudgetSettings } from '../budget/settings.js';
import { newGameDailyUsage } from '../jobs/new-game-daily-limit.js';
import {
  cardTrailerUrl,
  publicCardMedia,
  readPublicCardImage,
  testedTrailerBuilds,
  viewerTrailerUrl,
} from './public-card.js';
import { gameAccesses, playGrants } from './access-batch.js';
import {
  chooseGameLogo,
  gameLogoBytes,
  gameLogoMedia,
  gameLogoRequests,
  logoChoice,
  logoImageResponse,
} from '../new-game/logos.js';
export const prefix = '/api/v1';
function editorGallery(media: { uiLibrary?: string; uiLibraryBuildId?: string } | undefined) {
  return media?.uiLibrary && media.uiLibraryBuildId
    ? { uiLibrary: media.uiLibrary, uiLibraryBuildId: media.uiLibraryBuildId }
    : {};
}

async function commitAuditIds(deps: AppDeps): Promise<string[]> {
  try {
    const response = await fetch(
      `${deps.config.commitInternalUrl.replace(/\/$/u, '')}/internal/admin/games/failed-create-audits`,
      {
        headers: { 'x-ogm-internal': deps.config.internalToken, 'x-ogm-service': 'commit' },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) throw new Error('audit lookup failed');
    const body = (await response.json().catch(() => null)) as { gameIds?: unknown } | null;
    if (!Array.isArray(body?.gameIds) || body.gameIds.some((id) => typeof id !== 'string'))
      throw new Error('invalid audit response');
    return body.gameIds as string[];
  } catch {
    throw new HttpError(503, 'create_audit_unavailable');
  }
}

export async function failedCreateCandidates(deps: AppDeps) {
  // The commit service only includes creates whose repository lookup failed, so no remote game folder was reachable.
  const auditedIds = await commitAuditIds(deps);
  return auditedIds.flatMap((id) => failedCreateCandidate(deps, id));
}

function failedCreateCandidate(deps: AppDeps, id: string) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get();
  if (!game || game.repoUrl !== null || game.githubOwner !== null || game.githubRepo !== null) return [];
  const release = deps.db
    .select({ id: schema.releases.id })
    .from(schema.releases)
    .where(eq(schema.releases.gameId, id))
    .get();
  const job = deps.db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.gameId, id)).get();
  const scope = deps.db
    .select({ id: schema.scopeSessions.id })
    .from(schema.scopeSessions)
    .where(eq(schema.scopeSessions.gameId, id))
    .get();
  const daemon =
    game.slug === null
      ? undefined
      : deps.db
          .select({ slug: schema.gameDaemons.slug })
          .from(schema.gameDaemons)
          .where(eq(schema.gameDaemons.slug, game.slug))
          .get();
  return release || job || scope || daemon ? [] : [{ id, title: game.title, createdAt: game.createdAt }];
}

export async function pruneFailedCreate(deps: AppDeps, id: string): Promise<boolean> {
  if (isGameProvisioning(id)) return false;
  if (failedCreateCandidate(deps, id).length === 0 || isGameProvisioning(id)) return false;
  const auditIds = await commitAuditIds(deps);
  if (!auditIds.includes(id) || failedCreateCandidate(deps, id).length === 0 || isGameProvisioning(id)) return false;
  const removed = deps.db.delete(schema.games).where(eq(schema.games.id, id)).run();
  if (removed.changes === 0) return false;
  return true;
}

export function setup(deps: AppDeps): void {
  deps.registry.repoProvisioner ??= new CommitServiceRepoProvisioner({
    baseUrl: deps.config.commitInternalUrl,
    token: deps.config.commitServiceToken,
    instanceRepo: deps.config.instanceRepo,
    templateRef: deps.config.gameTemplateRef,
  });
  deps.registry.gameResolver = async (id) => {
    const game = deps.db
      .select({ ownerId: schema.games.ownerId, visibility: schema.games.visibility })
      .from(schema.games)
      .where(eq(schema.games.id, id))
      .get();
    return game ?? null;
  };
}

const createBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    repoVisibility: z.enum(['public', 'private']),
    logo: logoChoice.optional(),
    draftId: z.string().min(1).optional(),
  })
  .strict();
const patchBody = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    logo: logoChoice.optional(),
    preserveSlug: z.boolean().optional(),
    preserveVisibility: z.boolean().optional(),
    visibility: z.enum(['listed', 'private']).optional(),
    releaseState: z.enum(['released', 'coming_soon']).optional(),
    demo: z.boolean().optional(),
    creatorName: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.title !== undefined ||
      body.logo !== undefined ||
      body.visibility !== undefined ||
      body.releaseState !== undefined ||
      body.demo !== undefined ||
      body.creatorName !== undefined,
    { message: 'no changes' },
  );

const routes = new Hono<ApiBindings>()
  .get('/games/:id/card-image/:token', async (c) => {
    c.header('Cache-Control', 'no-store');
    const image = await readPublicCardImage(c.var.deps, c.req.param('id'), c.req.param('token'), c.var.principal);
    c.header('Content-Type', image.type);
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(image.bytes));
  })
  .get('/games/:id/new-game-logo/:file', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const game = findVisibleGame(deps.db, c.req.param('id'), actorFromPrincipal(principal));
    return logoImageResponse(await gameLogoBytes(deps, game, c.req.param('file')));
  })
  .post('/games', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
    const body = await parseBody(c, createBody);
    if (!c.get('deps').registry.repoProvisioner) throw new HttpError(503, 'repo_provisioner_unavailable');
    // Creators never connect GitHub: the operator installed the App on the instance repository once.
    const deps = c.get('deps');
    const qa = readQaState(deps.db);
    const isQaCreator = qa?.userId === principal.userId;
    const repository = isQaCreator ? deps.config.qaInstanceRepo : undefined;
    if (
      isQaCreator &&
      (!repository ||
        `${repository.owner}/${repository.name}`.toLowerCase() ===
          `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`.toLowerCase())
    )
      throw new HttpError(503, 'qa_repository_not_configured');
    const result = deps.sqlite
      .transaction(() => {
        const existing = body.draftId ? draftGame(deps.db, body.draftId, principal.userId) : undefined;
        if (existing) return { game: existing } as const;
        const zone = getBudgetSettings(deps.db, budgetDefaults(deps)).resetZone;
        const daily = newGameDailyUsage(deps.db, principal.userId, new Date(), zone);
        if (
          principal.platformRole === 'none' &&
          deps.config.testerNewGamesPerDay !== undefined &&
          daily.count >= deps.config.testerNewGamesPerDay
        )
          return { refusal: daily.resetsAt } as const;
        const game = createGameRow(deps.db, {
          ownerId: principal.userId,
          title: body.title,
          ...(body.logo
            ? { newGameLogo: chooseGameLogo(deps, principal.userId, body.title, body.logo) ?? undefined }
            : {}),
          repoVisibility: body.repoVisibility,
          repository,
        });
        if (body.draftId) attachDraftAtCreate(deps.db, body.draftId, principal.userId, game.id);
        return { game } as const;
      })
      .immediate();
    if (result.refusal !== undefined)
      return c.json(
        refusalView(budgetAudience(c), {
          error: 'energy_limit_reached',
          remainingMicroUsd: 0,
          resetsAt: result.refusal,
          offers: ['ask_admin'],
          window: 'day',
        }),
        402,
      );
    // A failed create keeps its row (title, art, attached answers) and names it, so it is resumed, never redone.
    return c.json(gameResponse(await provisionWithRetry(deps, result.game), deps.db), 201);
  })
  .get('/games', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const db = c.get('deps').db;
    const games =
      principal.platformRole === 'qa'
        ? db
            .select()
            .from(schema.games)
            .where(sql`${schema.games.delistedAt} is null`)
            .all()
        : listGames(db, actorFromPrincipal(principal));
    const plays = db.select().from(schema.gamePlays).where(eq(schema.gamePlays.userId, principal.userId)).all();
    const playedAt = new Map(plays.map((play) => [play.gameId, play.lastPlayedAt]));
    const apiOrigin = publicResourceRoot(c.get('deps').config, c.req.raw);
    const media = await gameMedia(
      c.get('deps'),
      games.map((game) => game.id),
      { principal, headers: c.req.raw.headers, apiOrigin },
    );
    const cardIds = games.filter((game) => game.releaseState === 'coming_soon').map((game) => game.id);
    const cardBuilds = gameMediaBuilds(c.get('deps'), cardIds);
    const cardBuildIds = new Map(cardBuilds.map(({ gameId, buildId }) => [gameId, buildId]));
    const cardMedia = await gameMedia(c.get('deps'), cardIds, undefined, undefined, cardBuilds);
    const stats = gameStats(db, games);
    const creatorNames = gameCreatorNames(db, games);
    const access = games.length ? gameAccesses(db, principal.userId) : new Map<string, 'hide' | 'play' | 'edit'>();
    const granted = games.length ? playGrants(db, principal.userId) : new Set<string>();
    // A game with a published release is live: the menu's status shows it beside the game (#854).
    const live = new Set(
      games.length === 0
        ? []
        : db
            .selectDistinct({ gameId: schema.releases.gameId })
            .from(schema.releases)
            .where(
              inArray(
                schema.releases.gameId,
                games.map((game) => game.id),
              ),
            )
            .all()
            .map((row) => row.gameId),
    );
    const canPlayByGame = new Map(
      games.map((game) => [
        game.id,
        authorize(actorFromPrincipal(principal), 'game.play', {
          ownerId: game.ownerId,
          visibility: game.visibility,
          releaseState: game.releaseState,
          granted: granted.has(game.id),
          gameAccess: access.get(game.id),
        }).ok,
      ]),
    );
    const trailerGames = games.filter((game) => game.releaseState === 'coming_soon' && canPlayByGame.get(game.id));
    const tested = testedTrailerBuilds(
      c.get('deps'),
      trailerGames.flatMap((game) => [cardMedia.get(game.id), media.get(game.id)]),
    );
    const trailers = new Map<string, string>();
    const missing: string[] = [];
    for (const game of trailerGames) {
      const trailerUrl =
        cardTrailerUrl(c.get('deps'), game.id, cardMedia.get(game.id), tested) ??
        viewerTrailerUrl(c.get('deps'), game.id, media.get(game.id), tested);
      if (trailerUrl) trailers.set(game.id, trailerUrl);
      else missing.push(game.id);
    }
    for (const [gameId, trailer] of await mainTrailers(c.get('deps'), missing)) trailers.set(gameId, trailer.url);
    const logoRequests = gameLogoRequests(c.get('deps'), games);
    const responseGames = await Promise.all(
      games.map(async (game) => {
        const canPlay = canPlayByGame.get(game.id) === true;
        const viewerMedia = media.get(game.id);
        const card = cardMedia.get(game.id);
        const trailerUrl = trailers.get(game.id);
        const artwork =
          game.releaseState === 'coming_soon'
            ? { ...publicCardMedia(game.id, card, apiOrigin), ...editorGallery(viewerMedia) }
            : viewerMedia;
        return directCardMedia(c, cardBuildIds.get(game.id), {
          ...listedGameResponse(db, game),
          creatorName: creatorNames.get(game.id),
          ...(canPlay ? {} : { repo: null, ownerId: '' }),
          canManageAccess: principal.capability === 'creator' && game.ownerId === principal.userId,
          canEdit: authorize(actorFromPrincipal(principal), 'game.edit', {
            ownerId: game.ownerId,
            gameAccess: access.get(game.id),
          }).ok,
          canManageRelease:
            principal.capability === 'creator' &&
            ((game.releaseState === 'coming_soon' &&
              (principal.platformRole === 'admin' || principal.platformRole === 'maintainer')) ||
              authorize(actorFromPrincipal(principal), 'game.delist', {
                ownerId: game.ownerId,
              }).ok),
          canPlay,
          ...withWizardLogo(artwork, await gameLogoMedia(c.get('deps'), game, logoRequests)),
          ...(trailerUrl ? { trailerUrl: apiOrigin + trailerUrl } : {}),
          stats: stats.get(game.id),
          lastPlayedAt: playedAt.get(game.id) ?? null,
          live: live.has(game.id),
        });
      }),
    );
    return c.json({ games: responseGames });
  })
  .get('/games/:id', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const game = findVisibleGame(c.get('deps').db, c.req.param('id'), actorFromPrincipal(principal));
    const gameAccess = getGameAccess(c.get('deps').db, game.id, principal.userId);
    requireAuthorization(
      authorize(actorFromPrincipal(principal), 'game.play', {
        ownerId: game.ownerId,
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: hasGameGrant(c.get('deps').db, game.id, principal.userId),
        gameAccess,
      }),
    );
    const apiOrigin = publicResourceRoot(c.get('deps').config, c.req.raw);
    const cardBuilds = game.releaseState === 'coming_soon' ? gameMediaBuilds(c.get('deps'), [game.id]) : [];
    const [viewerMediaByGame, cardMediaByGame] = await Promise.all([
      gameMedia(c.get('deps'), [game.id], { principal, headers: c.req.raw.headers, apiOrigin }),
      cardBuilds.length ? gameMedia(c.get('deps'), [game.id], undefined, undefined, cardBuilds) : undefined,
    ]);
    const viewerMedia = viewerMediaByGame.get(game.id);
    const card = cardMediaByGame?.get(game.id);
    const trailerUrl =
      game.releaseState === 'coming_soon'
        ? (cardTrailerUrl(c.get('deps'), game.id, card) ??
          viewerTrailerUrl(c.get('deps'), game.id, viewerMedia) ??
          (await mainTrailer(c.get('deps'), game.id))?.url)
        : undefined;
    const artwork =
      game.releaseState === 'coming_soon'
        ? { ...publicCardMedia(game.id, card, apiOrigin), ...editorGallery(viewerMedia) }
        : viewerMedia;
    return directCardJson(c, cardBuilds[0]?.buildId, {
      ...gameResponse(game, c.get('deps').db),
      creatorName: gameCreatorName(c.get('deps').db, game),
      canEdit: authorize(actorFromPrincipal(principal), 'game.edit', {
        ownerId: game.ownerId,
        gameAccess,
      }).ok,
      canManageRelease:
        principal.capability === 'creator' &&
        (principal.platformRole === 'admin' ||
          principal.platformRole === 'maintainer' ||
          game.ownerId === principal.userId),
      ...withWizardLogo(artwork, await gameLogoMedia(c.get('deps'), game)),
      ...(trailerUrl ? { trailerUrl: apiOrigin + trailerUrl } : {}),
      stats: gameStats(c.get('deps').db, [game]).get(game.id),
    });
  })
  // Every shareable `/play/<ref>` link lands here: the current slug, a slug the game has outgrown, or its id.
  .get('/games/resolve/:ref', (c) => {
    const game = findGameBySlugOrId(c.get('deps').db, c.req.param('ref'));
    if (!game) throw new HttpError(404, 'game_not_found');
    if (game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
    const current = c.get('principal');
    if (game.releaseState === 'coming_soon' && current.kind === 'anonymous') throw new HttpError(403, 'coming_soon');
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(
      authorize(actorFromPrincipal(principal), 'game.play', {
        ownerId: game.ownerId,
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: hasGameGrant(c.get('deps').db, game.id, principal.userId),
        gameAccess: getGameAccess(c.get('deps').db, game.id, principal.userId),
      }),
    );
    return c.json({ game: gameResponse(game, c.get('deps').db) });
  })
  .post('/games/:id/play', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const db = c.get('deps').db;
    const game = findGame(db, c.req.param('id'));
    requireAuthorization(
      authorize(actorFromPrincipal(principal), 'game.play', {
        ownerId: game.ownerId,
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: hasGameGrant(db, game.id, principal.userId),
        gameAccess: getGameAccess(db, game.id, principal.userId),
      }),
    );
    const lastPlayedAt = new Date().toISOString();
    const suppliedId = c.req.header('x-ogm-play-id');
    if (suppliedId && !z.uuid().safeParse(suppliedId).success) throw new HttpError(400, 'invalid_play_id');
    db.transaction((tx) => {
      tx.insert(schema.gamePlays)
        .values({ gameId: game.id, userId: principal.userId, lastPlayedAt })
        .onConflictDoUpdate({ target: [schema.gamePlays.gameId, schema.gamePlays.userId], set: { lastPlayedAt } })
        .run();
      const sessions = schema.gamePlaySessions;
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      tx.delete(sessions).where(lt(sessions.createdAt, cutoff)).run();
      const recent =
        tx
          .select({ value: count() })
          .from(sessions)
          .where(and(eq(sessions.gameId, game.id), eq(sessions.userId, principal.userId)))
          .get()?.value ?? 0;
      if (recent < 100) {
        const inserted = tx
          .insert(sessions)
          .values({
            gameId: game.id,
            id: suppliedId ?? randomUUID(),
            userId: principal.userId,
            createdAt: lastPlayedAt,
          })
          .onConflictDoNothing()
          .run();
        if (inserted.changes) {
          tx.insert(schema.gamePlayTotals)
            .values({ gameId: game.id, plays: 1 })
            .onConflictDoUpdate({
              target: schema.gamePlayTotals.gameId,
              set: { plays: sql`${schema.gamePlayTotals.plays} + 1` },
            })
            .run();
        }
      }
    });
    return c.json({ lastPlayedAt });
  })
  .patch('/games/:id', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const body = await parseBody(c, patchBody);
    const stateOnly =
      body.releaseState !== undefined &&
      body.title === undefined &&
      body.logo === undefined &&
      body.visibility === undefined &&
      body.demo === undefined &&
      body.creatorName === undefined &&
      body.preserveSlug === undefined;
    const demoOnly = body.demo !== undefined && Object.keys(body).length === 1;
    const globalAdmin = principal.platformRole === 'admin' || principal.platformRole === 'maintainer';
    const game = demoOnly
      ? authorizedGameById(c, 'game.edit', c.req.param('id'))
      : stateOnly && globalAdmin
        ? findGame(c.get('deps').db, c.req.param('id'))
        : findVisibleGame(c.get('deps').db, c.req.param('id'), actorFromPrincipal(principal));
    if (!demoOnly && !(stateOnly && globalAdmin))
      requireAuthorization(
        authorize(actorFromPrincipal(principal), stateOnly ? 'game.delist' : 'game.edit', {
          ownerId: game.ownerId,
        }),
      );
    const deps = c.get('deps');
    const { preserveSlug, preserveVisibility, logo, ...requestedChanges } = body;
    const changes =
      body.releaseState === 'released' && game.releaseState === 'coming_soon' && !preserveVisibility
        ? { ...requestedChanges, visibility: 'listed' as const }
        : requestedChanges;
    if (changes.visibility === 'listed' && game.visibility !== 'listed') assertGameListable(deps, game);
    const title = changes.title;
    const slug =
      title !== undefined && title !== game.title && !preserveSlug
        ? assignSlug(deps.db, title, { gameId: game.id, slug: game.slug })
        : game.slug;
    deps.db.transaction((tx) => {
      const logoChange =
        logo === undefined ? {} : { newGameLogo: chooseGameLogo(deps, game.ownerId, title ?? game.title, logo) };
      tx.update(schema.games)
        .set({ ...changes, slug, ...logoChange })
        .where(eq(schema.games.id, game.id))
        .run();
      if (
        (changes.visibility !== undefined && changes.visibility !== game.visibility) ||
        (changes.releaseState !== undefined && changes.releaseState !== game.releaseState)
      )
        invalidateArtifactGrants(tx, 'game', game.id);
      if (
        (changes.releaseState === 'released' && game.releaseState === 'coming_soon') ||
        (changes.visibility === 'listed' && game.visibility !== 'listed' && game.releaseState === 'released')
      )
        tx.insert(schema.gameHealthEvents)
          .values({ gameId: game.id, gameSlug: slug, createdAt: new Date().toISOString() })
          .run();
    });
    const updated = findGame(deps.db, game.id);
    return c.json({ ...gameResponse(updated, deps.db), creatorName: gameCreatorName(deps.db, updated) });
  })
  .post('/games/:id/provision', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const game = findVisibleGame(c.get('deps').db, c.req.param('id'), actorFromPrincipal(principal));
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.edit', { ownerId: game.ownerId }));
    return c.json(gameResponse(await provisionWithRetry(c.get('deps'), game), c.get('deps').db));
  })
  .get('/internal/admin/games/prune-failed-candidates', async (c) => {
    requireCommitService(c);
    return c.json({ games: await failedCreateCandidates(c.get('deps')) });
  })
  .delete('/internal/admin/games/:id/prune-failed', async (c) => {
    requireCommitService(c);
    return c.json({ removed: await pruneFailedCreate(c.get('deps'), c.req.param('id')) });
  });

function requireCommitService(c: Parameters<typeof requirePrincipal>[0]): void {
  const deps = c.get('deps');
  if (
    !sameSecret(c.req.header('x-ogm-internal') ?? '', deps.config.internalToken) ||
    c.req.header('x-ogm-service') !== 'commit'
  )
    throw new HttpError(403, 'forbidden');
}

export default routes;
