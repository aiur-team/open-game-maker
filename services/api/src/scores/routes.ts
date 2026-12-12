import { createHash } from 'node:crypto';

import type { Principal, ScoreSubmitResult, WebScoreSubmit } from '@ogm/contracts';
import { ScoreListQuerySchema, WebScoreSubmitSchema } from '@ogm/contracts/scores';
import { authorize } from '@ogm/policy';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { currentPublishedBuild, recentlySupersededBuild } from '../artifacts/published.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { gameScoreReviewer } from '../games/authorize.js';
import { findVisibleGame, getGameAccess, hasGameGrant, type GameRow } from '../games/games.js';
import { scoreboardsForBuild } from './boards.js';
import { scorePlausibility } from './plausibility.js';
import {
  bestFor,
  findScore,
  householdRank,
  insertScore,
  listScores,
  scoresForReview,
  setScoreReview,
} from './store.js';

export const prefix = '/api/v1';

const scoreQuery = ScoreListQuerySchema.extend({
  limit: z.preprocess(
    (value) => (typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : value),
    ScoreListQuerySchema.shape.limit,
  ),
});
const limitByApp = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();
const scoreReview = z.strictObject({ action: z.enum(['approve', 'hide']) });

export function setup(deps: AppDeps): void {
  limitByApp.set(deps, createRateLimiter(30, 60_000));
}

type UserPrincipal = Extract<Principal, { kind: 'user' }>;
type WebScoreResult = ScoreSubmitResult & { flags: string[] };

function scorePrincipal(c: Parameters<typeof requirePrincipal>[0]): UserPrincipal {
  const principal = requirePrincipal(c, ['user']);
  const expectedAccount = c.req.header('x-ogm-score-account');
  if (expectedAccount && expectedAccount !== principal.userId) throw new HttpError(409, 'account_changed');
  return principal;
}

function playableGame(c: Parameters<typeof requirePrincipal>[0]): { principal: UserPrincipal; game: GameRow } {
  const principal = scorePrincipal(c);
  const actor = actorFromPrincipal(principal);
  const { db } = c.get('deps');
  const gameId = c.req.param('gameId');
  if (!gameId) throw new HttpError(400, 'invalid_request');
  const game = findVisibleGame(db, gameId, actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(db, game.id, principal.userId),
      gameAccess: getGameAccess(db, game.id, principal.userId),
    }),
  );
  return { principal, game };
}

function reviewableGame(c: Parameters<typeof requirePrincipal>[0]): GameRow {
  const principal = scorePrincipal(c);
  const deps = c.get('deps');
  const gameId = c.req.param('gameId');
  if (!gameId) throw new HttpError(400, 'invalid_request');
  const game = findVisibleGame(deps.db, gameId, actorFromPrincipal(principal));
  if (!gameScoreReviewer(deps, principal)(game.ownerId)) throw new HttpError(403, 'forbidden');
  return game;
}

function publishedScoreboards(deps: AppDeps, gameId: string) {
  const buildId = currentPublishedBuild(deps, gameId);
  return buildId ? scoreboardsForBuild(deps, gameId, buildId) : [];
}

// HX-29 replaces this RFC 8785 subset when its shared canonicalizer is available. The web DTO contains
// only objects, strings and safe integers, and the JSON parser has already excluded undefined values.
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const fields = value as Record<string, unknown>;
  return `{${Object.keys(fields)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(fields[key])}`)
    .join(',')}}`;
}

function releaseForBuild(deps: AppDeps, gameId: string, body: WebScoreSubmit): string | null {
  const row = deps.sqlite
    .prepare<[string, string, string | null, string | null], { id: string }>(
      'SELECT id FROM releases WHERE game_id = ? AND build_id = ? AND (? IS NULL OR id = ?) ORDER BY seq DESC LIMIT 1',
    )
    .get(gameId, body.buildId, body.releaseId ?? null, body.releaseId ?? null);
  if (body.releaseId && !row) throw new HttpError(422, 'unknown_release');
  return row?.id ?? null;
}

function persistScore(deps: AppDeps, game: GameRow, principal: UserPrincipal, body: WebScoreSubmit): WebScoreResult {
  const { db, sqlite } = deps;
  const digest = createHash('sha256').update(canonicalize(body)).digest('hex');
  return sqlite
    .transaction((): WebScoreResult => {
      const existing = findScore(db, body.id);
      if (existing) {
        if (
          existing.gameId !== game.id ||
          existing.accountUserId !== principal.userId ||
          existing.contentSha256 !== digest
        )
          throw new HttpError(409, 'id_reused');
        return {
          id: body.id,
          status: 'duplicate',
          personalBest: false,
          flags: existing.flags ? JSON.parse(existing.flags) : [],
        };
      }

      if (
        currentPublishedBuild(deps, game.id) !== body.buildId &&
        !recentlySupersededBuild(deps, game.id, body.buildId)
      ) {
        deps.log({ event: 'score_not_published', gameId: game.id, buildId: body.buildId });
        throw new HttpError(422, 'not_published');
      }
      const board = scoreboardsForBuild(deps, game.id, body.buildId).find(({ key }) => key === body.board);
      if (!board) throw new HttpError(422, 'unknown_board');
      const releaseId = releaseForBuild(deps, game.id, body);
      const previous = bestFor(sqlite, game.id, board, principal.userId);
      const flags = scorePlausibility(body, board, previous?.value);
      const now = new Date().toISOString();
      insertScore(db, {
        id: body.id,
        gameId: game.id,
        boardKey: body.board,
        accountUserId: principal.userId,
        playerName: body.player ?? principal.displayName ?? 'Player',
        value: body.value,
        releaseId,
        buildId: body.buildId,
        contentSha256: digest,
        source: 'web',
        signature: 'session',
        flags: flags.length ? JSON.stringify(flags) : '',
        achievedAt: now,
        clockTrusted: true,
        receivedAt: now,
        runJson: body.run ? JSON.stringify(body.run) : null,
      });
      const rank = householdRank(sqlite, game.id, board, body.id);
      const personalBest =
        flags.length === 0 &&
        (!previous || (board.order === 'asc' ? body.value < previous.value : body.value > previous.value));
      return {
        id: body.id,
        status: flags.length ? 'flagged' : 'accepted',
        flags,
        personalBest,
        ...(rank === undefined ? {} : { rank }),
      };
    })
    .immediate();
}

const routes = new Hono<ApiBindings>()
  .post('/games/:gameId/scores', bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header('Cache-Control', 'no-store');
    const { principal, game } = playableGame(c);
    const deps = c.get('deps');
    if (limitByApp.get(deps)?.(`${principal.userId}:${game.id}`) === false) throw new HttpError(429, 'rate_limited');
    return c.json(persistScore(deps, game, principal, await parseBody(c, WebScoreSubmitSchema)));
  })
  .get('/games/:gameId/scores', (c) => {
    c.header('Cache-Control', 'no-store');
    const { principal, game } = playableGame(c);
    const { board, scope = 'mine', limit = 20 } = parseQuery(c, scoreQuery);
    const deps = c.get('deps');
    const definition = publishedScoreboards(deps, game.id).find(({ key }) => key === board);
    if (!definition) throw new HttpError(422, 'unknown_board');
    return c.json(listScores(deps.sqlite, game.id, definition, principal.userId, scope, limit));
  })
  .get('/games/:gameId/scores/review', (c) => {
    c.header('Cache-Control', 'no-store');
    const game = reviewableGame(c);
    const deps = c.get('deps');
    const titles = new Map(publishedScoreboards(deps, game.id).map(({ key, title }) => [key, title]));
    const entries = scoresForReview(deps.sqlite, game.id).map((score) => ({
      ...score,
      boardTitle: titles.get(score.board),
    }));
    return c.json({ entries });
  })
  .patch('/games/:gameId/scores/:id', bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header('Cache-Control', 'no-store');
    requirePrincipal(c, ['user']);
    const { action } = await parseBody(c, scoreReview);
    const game = reviewableGame(c);
    const id = c.req.param('id');
    const review = action === 'approve' ? 'approved' : 'hidden';
    const deps = c.get('deps');
    const result = deps.sqlite
      .transaction(() => {
        if (review === 'approved') {
          const score = findScore(deps.db, id);
          // A repeat of an earlier approval still succeeds after the board is removed.
          if (
            score?.gameId === game.id &&
            score.flags &&
            score.review === 'auto' &&
            !publishedScoreboards(deps, game.id).some(({ key }) => key === score.boardKey)
          ) {
            throw new HttpError(422, 'unknown_board');
          }
        }
        return setScoreReview(deps.sqlite, game.id, id, review);
      })
      .immediate();
    if (result === 'not_found') throw new HttpError(404, 'score_not_found');
    if (result === 'already_reviewed') throw new HttpError(409, 'score_already_reviewed');
    return c.json({ id, review });
  });

export default routes;
