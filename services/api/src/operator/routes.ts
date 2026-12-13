import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { and, eq, sql } from 'drizzle-orm';

import { RepositoryRebindRequestSchema, ReviewSubmission, reviewPath } from '@ogm/contracts';
import { schema } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { hasInternalCredential } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { ARCHIVE_LIMITS } from '../builds/untar.js';
import { PLAYER_UPLOAD_LIMIT, putPlayerRelease } from '../exports/store.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { reviewNumber } from '../reviews/numbers.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { gameResponse } from '../games/games.js';
import { OperatorRegisterBody, registerOperatorGame } from './register.js';
import { rebindOperatorGame } from './rebind-game.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { PUBLISH_ACTOR, publishArchive } from './publish.js';
import { reviewStalls } from '../review-rounds/stalls.js';
import { reconcileStale } from '../review-rounds/heartbeat.js';
import { reviewAllowsClose, reviewApprovalsSettled } from '../review-rounds/close-gate.js';
import { phaseOwner } from '../review-rounds/owners.js';
import { listTracks, reviewCheckout } from '../review-rounds/tracks.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { ensureCommit } from './ensure-commit.js';
import { latestPublishedPrototypeRound } from '../review-rounds/store.js';
import {
  heldRound,
  latestPlayCheck,
  phonePass,
  PlayCheckRecord,
  playCheckWait,
  storePlayCheck,
} from '../review-rounds/play-checks.js';
import { postPrototypeReview } from './prototype-review.js';
import { appCheckRecordBody, checkRecordBody, passedChecks, recordChecks } from '../builds/check-records.js';
import { issueGrant } from '../artifacts/grants.js';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { backfillReleases, inspectReleaseBackfill } from '../releases/backfill.js';
import { applyReleaseCheck, releaseCheckInventory } from '../releases/release-check.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { ReleaseError } from '../releases/errors.js';
import { releaseDesign } from '../releases/service.js';
import { z } from 'zod';

// An operator's route to publish a build for a game the app registered against a repository whose own tickets are
// not Game Maker jobs — the daemon's `before_remove` hook never runs for them, so nothing ever uploads a build.
// Nothing here is reachable with a user session: the caller presents the internal token in its own header, as the
// New Game routes do. A game's facts come first, so the host script knows where to build before it uploads.
export const prefix = '/internal/operator';

const SHA = /^[0-9a-f]{40}$/u;
const releaseDesignQuery = z.object({ rev: z.coerce.number().int().nonnegative() }).strict();
const releaseInventoryQuery = z.object({
  rejectedBuildId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/u)
    .optional(),
});
const designRev = z.number().int().nonnegative();
const releaseCheckBody = z.union([
  z.object({ result: z.literal('passed'), designRev }).strict(),
  z.object({ result: z.literal('failed'), designRev }).strict(),
  z.object({ result: z.literal('failed'), releaseId: z.string().min(1).max(200) }).strict(),
]);

function requireOperator(c: Context<ApiBindings>): void {
  if (!hasInternalCredential(c)) throw new HttpError(401, 'unauthenticated');
}

function gameFor(deps: AppDeps, ref: string) {
  const game = findGameBySlugOrId(deps.db, ref);
  if (!game) throw new HttpError(404, 'game_not_found');
  return game;
}

function releaseOutcome(deps: AppDeps, buildId: string) {
  const outcome =
    deps.db
      .select({ value: schema.publishChecks.publishResult })
      .from(schema.publishChecks)
      .where(eq(schema.publishChecks.buildId, buildId))
      .get()?.value ?? 'skipped';
  return outcome === 'skipped_private'
    ? { publishResult: 'skipped', skipReason: 'private' }
    : { publishResult: outcome };
}

// What the host script needs to build the game at a SHA and to say what it is replacing: the game's folder in the
// instance repository, the checkout the daemon row registered and the build the main branch serves now.
function facts(deps: AppDeps, game: ReturnType<typeof gameFor>) {
  const daemon = daemonRowForGame(deps.db, game.id);
  const branch = deps.db
    .select({ id: schema.branches.id, latestBuildId: schema.branches.latestBuildId })
    .from(schema.branches)
    .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.name, 'main')))
    .get();
  const build = branch?.latestBuildId
    ? deps.db
        .select({
          id: schema.builds.id,
          gitSha: schema.builds.gitSha,
          status: schema.builds.status,
          createdAt: schema.builds.createdAt,
        })
        .from(schema.builds)
        .where(eq(schema.builds.id, branch.latestBuildId))
        .get()
    : undefined;
  const latestPrototypeReview = deps.db
    .select({ id: schema.reviewRounds.id, sha: schema.reviewRounds.sha, postedAt: schema.reviewRounds.postedAt })
    .from(schema.reviewRounds)
    .where(and(eq(schema.reviewRounds.gameId, game.id), eq(schema.reviewRounds.track, 'prototype-publish')))
    .orderBy(sql`julianday(${schema.reviewRounds.postedAt}) DESC`, sql`rowid DESC`)
    .get();
  const baseline = deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:publish-baseline:${game.id}`))
    .get();
  let lastReviewed = latestPrototypeReview;
  try {
    const saved = baseline ? (JSON.parse(baseline.value) as { sha?: unknown; at?: unknown }) : null;
    if (
      saved &&
      typeof saved.sha === 'string' &&
      SHA.test(saved.sha) &&
      typeof saved.at === 'string' &&
      (!lastReviewed || saved.at > lastReviewed.postedAt)
    )
      lastReviewed = { id: '', sha: saved.sha, postedAt: saved.at };
  } catch {
    /* Invalid baseline cannot replace a review. */
  }
  return {
    game: {
      id: game.id,
      slug: game.slug,
      title: game.title,
      repo: { owner: game.githubOwner, name: game.githubRepo, path: game.githubPath },
      repoVisibility: game.repoVisibility,
    },
    visibility: game.visibility,
    daemon: daemon
      ? {
          port: daemon.port,
          checkoutPath: daemon.checkoutPath,
          unit: daemon.unit,
          envFile: daemon.envFile,
          status: daemon.status,
        }
      : null,
    branch: branch ? { id: branch.id, name: 'main', latestBuildId: branch.latestBuildId } : null,
    build: build ?? null,
    latestPrototypeReview: lastReviewed ?? null,
  };
}

const routes = new Hono<ApiBindings>()
  .get('/games/:ref/review-change/:pr', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const pr = c.req.param('pr');
    const sha = c.req.query('sha');
    if (!/^[1-9]\d{0,9}$/u.test(pr) || !sha || !SHA.test(sha)) throw new HttpError(400, 'invalid_review_change');
    const rounds = deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.gameId, game.id)).all();
    const values = new Map(
      deps.db
        .select()
        .from(schema.appMeta)
        .all()
        .map((row) => [row.key, row.value]),
    );
    const matches: { ticket: string; roundId: string }[] = [];
    for (const round of rounds) {
      if (round.verdict !== 'needs_work' || round.reReview !== false) continue;
      const latest =
        round.track === 'prototype-publish'
          ? latestPublishedPrototypeRound(deps.db, game.id)
          : rounds
              .filter(
                (candidate) =>
                  candidate.ticket === round.ticket &&
                  candidate.track === round.track &&
                  candidate.phase === round.phase,
              )
              .sort((a, b) => b.round - a.round)[0];
      if (latest?.id !== round.id) continue;
      const tickets: unknown = round.track === 'prototype-publish' ? JSON.parse(round.sourceTickets) : [round.ticket];
      if (!Array.isArray(tickets)) continue;
      for (const ticket of tickets) {
        if (
          typeof ticket !== 'string' ||
          values.get(`review:changed-pr:${round.id}:${ticket}`) !== pr ||
          (round.track === 'prototype-publish'
            ? values.get(`review:changed:${round.id}:${ticket}`)
            : round.changedPerNotesSha) !== sha
        )
          continue;
        const newer = rounds.some(
          (candidate) =>
            candidate.ticket === ticket &&
            candidate.id !== round.id &&
            candidate.postedAt >= round.postedAt &&
            candidate.verdict !== 'approved',
        );
        if (!newer) matches.push({ ticket, roundId: round.id });
      }
    }
    for (const [key, value] of values) {
      if (!key.startsWith('review:preview-verdict:')) continue;
      const id = key.slice('review:preview-verdict:'.length);
      try {
        const preview = JSON.parse(value) as { gameId?: unknown; ticket?: unknown; reReview?: unknown; at?: unknown };
        if (preview.gameId !== game.id || typeof preview.ticket !== 'string' || preview.reReview !== false) continue;
        if (values.get(`review:latest-preview:${game.id}:${preview.ticket}`) !== id) continue;
        const at = preview.at;
        if (typeof at !== 'string' || rounds.some((round) => round.ticket === preview.ticket && round.postedAt >= at))
          continue;
        if (
          values.get(`review:changed-pr:${id}:${preview.ticket}`) === pr &&
          values.get(`review:changed:${id}:${preview.ticket}`) === sha
        )
          matches.push({ ticket: preview.ticket, roundId: id });
      } catch {
        /* Ignore malformed historical state. */
      }
    }
    return c.json(matches.length === 1 ? { changedPerNotes: true, ...matches[0] } : { changedPerNotes: false });
  })
  .get('/games/:ref/review-close/:ticket', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const daemon = reviewDaemonForGame(deps.db, game.id);
    if (!daemon || game.githubPath == null) throw new HttpError(503, 'review_tracks_unavailable');
    const ticket = c.req.param('ticket');
    if (!/^[1-9][0-9]*$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    const sha = c.req.query('sha');
    if (!sha || !SHA.test(sha)) throw new HttpError(400, 'invalid_sha');
    const checkout = await reviewCheckout(daemon.checkoutPath, ticket, daemon.repo);
    await ensureCommit(checkout, sha);
    // Seed first-phase owners from the committed definitions before deciding that a ticket is untracked.
    const reviewedTracks = await listTracks(checkout, game.githubPath, sha);
    const currentTracks = await listTracks(checkout, game.githubPath);
    for (const track of [...reviewedTracks, ...currentTracks]) {
      const first = track.phases[0];
      if (first) phaseOwner(deps.db, game.id, track, first.id);
    }
    const owners = deps.db
      .select()
      .from(schema.reviewPhaseOwners)
      .where(eq(schema.reviewPhaseOwners.gameId, game.id))
      .all();
    const rounds = deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.gameId, game.id)).all();
    const intents = deps.db
      .select()
      .from(schema.reviewDispatchIntents)
      .where(eq(schema.reviewDispatchIntents.ticket, ticket))
      .all();
    const integratedChanges = new Set<string>();
    for (const round of rounds) {
      if (round.ticket !== ticket || !round.changedPerNotesSha) continue;
      const verified = deps.db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed-advance:${round.id}`))
        .get();
      if (verified?.value === round.changedPerNotesSha) integratedChanges.add(round.changedPerNotesSha);
    }
    const completedChangesHaveSuccessors = rounds.every((round) => {
      if (round.ticket !== ticket || !round.changedPerNotesSha || !integratedChanges.has(round.changedPerNotesSha))
        return true;
      const latest = rounds
        .filter(
          (candidate) =>
            candidate.ticket === ticket && candidate.track === round.track && candidate.phase === round.phase,
        )
        .sort((a, b) => b.round - a.round)[0];
      if (latest?.id !== round.id) return true;
      const track = reviewedTracks.find((candidate) => candidate.id === round.track);
      const index = track?.phases.findIndex((phase) => phase.id === round.phase) ?? -1;
      if (!track || index < 0) return false;
      const next = track.phases[index + 1];
      return !next || owners.some((owner) => owner.track === round.track && owner.phase === next.id);
    });
    return c.json({
      allowed:
        completedChangesHaveSuccessors &&
        reviewApprovalsSettled(ticket, rounds, intents) &&
        reviewAllowsClose(
          ticket,
          game.id,
          owners.map((owner) => ({ ...owner, status: '' })),
          rounds,
          integratedChanges,
        ),
    });
  })
  .get('/review-health', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    return c.json({ stale: reconcileStale(deps.db, Date.now(), deps.config.commandPollMs ?? 5000) });
  })
  .get('/review-stalls', (c) => {
    requireOperator(c);
    return c.json(reviewStalls(c.get('deps').db, Date.now()));
  })
  .put(
    '/handheld/player/:version',
    async (c, next) => {
      requireOperator(c);
      await next();
    },
    bodyLimit({
      maxSize: PLAYER_UPLOAD_LIMIT,
      onError: () => {
        throw new HttpError(413, 'player_upload_too_large');
      },
    }),
    async (c) => {
      const bytes = Buffer.from(await c.req.arrayBuffer());
      const result = await putPlayerRelease(
        c.get('deps').config.gamesRoot,
        c.req.param('version'),
        bytes,
        c.req.header('x-ogm-sha256'),
      );
      return c.json(result.release, result.reused ? 200 : 201);
    },
  )
  .post('/games', async (c) => {
    requireOperator(c);
    const result = registerOperatorGame(c.get('deps'), await parseBody(c, OperatorRegisterBody));
    return c.json(
      { ...gameResponse(result.game), descriptionCheck: result.descriptionCheck },
      result.created ? 201 : 200,
    );
  })
  .post('/games/:slug/rebind', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, RepositoryRebindRequestSchema);
    return c.json(rebindOperatorGame(c.get('deps').db, c.req.param('slug'), body));
  })
  .post(
    '/games/:ref/prototype-reviews/media',
    async (c, next) => {
      requireOperator(c);
      await next();
    },
    bodyLimit({ maxSize: 64 * 1024 * 1024, onError: (c) => c.json({ error: { code: 'media_too_large' } }, 413) }),
    async (c) => {
      const game = gameFor(c.get('deps'), c.req.param('ref'));
      const mime = c.req.header('content-type')?.split(';')[0]?.trim();
      if (mime !== 'video/mp4' && mime !== 'image/png') return c.json({ error: { code: 'invalid_media_type' } }, 415);
      const bytes = Buffer.from(await c.req.arrayBuffer());
      if (!bytes.length) return c.json({ error: { code: 'empty_media' } }, 400);
      const { hash } = await c.get('deps').blobStore.put(bytes, mime);
      return c.json({ gameId: game.id, hash, bytes: bytes.length }, 201);
    },
  )
  .post('/games/:ref/prototype-reviews', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const parsed = ReviewSubmission.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: { code: 'invalid_review', details: parsed.error.issues } }, 400);
    const result = await postPrototypeReview(deps, game, parsed.data);
    return c.json(result.body as object, result.status);
  })
  .post('/games/:ref/builds/:buildId/play-checks', bodyLimit({ maxSize: 65536 }), async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const parsed = PlayCheckRecord.safeParse(await c.req.json().catch(() => null));
    const buildId = c.req.param('buildId');
    if (!parsed.success || parsed.data.build.buildId !== buildId)
      return c.json({ error: { code: 'invalid_play_check' } }, 400);
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    if (!build || build.gameId !== game.id) throw new HttpError(404, 'build_not_found');
    const counted = storePlayCheck(deps.db, parsed.data, new Date().toISOString());
    const held = ReviewSubmission.safeParse(heldRound(deps.db, buildId));
    const posted =
      counted && held.success && phonePass(parsed.data) ? await postPrototypeReview(deps, game, held.data) : undefined;
    const body = { verdict: parsed.data.verdict, counted, ...(posted ? { review: posted.body } : {}) };
    /* A passing play whose held round could not post answers with that error, so the recorder reports it. */
    if (posted && posted.status >= 400) return c.json(body, posted.status);
    return c.json(body, counted ? 201 : 202);
  })
  .post('/games/:ref/builds/:buildId/prototype-review-check', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const buildId = c.req.param('buildId');
    const build = deps.db
      .select()
      .from(schema.builds)
      .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, game.id)))
      .get();
    if (!build || build.status !== 'tested') throw new HttpError(404, 'published_build_not_found');
    const hasRound = deps.db
      .select({ id: schema.reviewRounds.id })
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, game.id),
          eq(schema.reviewRounds.track, 'prototype-publish'),
          sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = ${buildId})`,
        ),
      )
      .get();
    const state = hasRound ? 'posted' : 'none';
    deps.db.update(schema.builds).set({ prototypeReviewState: state }).where(eq(schema.builds.id, buildId)).run();
    const branch = deps.db.select().from(schema.branches).where(eq(schema.branches.id, build.branchId)).get();
    if (state === 'none' && branch?.latestBuildId === buildId) {
      const key = `review:publish-baseline:${game.id}`;
      const previous = deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
      let priorAt = '';
      try {
        priorAt = previous ? ((JSON.parse(previous.value) as { at?: string }).at ?? '') : '';
      } catch {
        /* Replace invalid state. */
      }
      const at = new Date().toISOString();
      if (at >= priorAt)
        deps.db
          .insert(schema.appMeta)
          .values({ key, value: JSON.stringify({ sha: build.gitSha, at }) })
          .onConflictDoUpdate({
            target: schema.appMeta.key,
            set: { value: JSON.stringify({ sha: build.gitSha, at }) },
          })
          .run();
    }
    return c.json({ state });
  })
  .get('/prototype-review-gaps', (c) => {
    requireOperator(c);
    const gaps = c
      .get('deps')
      .db.select({ slug: schema.games.slug, buildId: schema.builds.id })
      .from(schema.builds)
      .innerJoin(schema.games, eq(schema.games.id, schema.builds.gameId))
      .where(
        and(
          eq(schema.builds.status, 'tested'),
          eq(schema.builds.prototypeReviewState, 'pending'),
          sql`NOT EXISTS (
            SELECT 1 FROM ${schema.publishChecks}
            WHERE ${schema.publishChecks.gameId} = ${schema.games.id}
              AND ${schema.publishChecks.buildId} = ${schema.builds.id}
              AND ${schema.publishChecks.publishResult} IN ('pending', 'failed')
          )`,
        ),
      )
      .all()
      .filter((gap): gap is { slug: string; buildId: string } => Boolean(gap.slug))
      /* A round held for its gameplay check is accounted for until a phone play passes: then it should have posted. */
      .filter(
        (gap) => !heldRound(c.get('deps').db, gap.buildId) || phonePass(latestPlayCheck(c.get('deps').db, gap.buildId)),
      );
    return c.json({ gaps });
  })
  .get('/games/:ref/builds/:buildId/prototype-review', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const buildId = c.req.param('buildId');
    const round = deps.db
      .select({ id: schema.reviewRounds.id, round: schema.reviewRounds.round })
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, game.id),
          eq(schema.reviewRounds.track, 'prototype-publish'),
          sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = ${buildId})`,
        ),
      )
      .get();
    const latest = latestPlayCheck(deps.db, buildId);
    const waiting =
      round || !heldRound(deps.db, buildId) || phonePass(latest) ? undefined : playCheckWait(buildId, latest);
    return c.json({
      recorded: Boolean(round),
      ...(round ? { roundId: round.id, round: round.round } : {}),
      ...(waiting ? { waiting } : {}),
    });
  })
  .post('/games/:ref/builds/:buildId/prototype-review/retry', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const buildId = c.req.param('buildId');
    const held = ReviewSubmission.safeParse(heldRound(deps.db, buildId));
    if (!held.success || !phonePass(latestPlayCheck(deps.db, buildId))) return c.json({ retried: false });
    const posted = await postPrototypeReview(deps, game, held.data);
    return c.json(posted.body as object, posted.status);
  })
  .get('/games/:ref', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    return c.json(facts(deps, gameFor(deps, c.req.param('ref'))));
  })
  .post('/app/publish-checks', bodyLimit({ maxSize: 65536 }), async (c) => {
    requireOperator(c);
    const input = await parseBody(c, appCheckRecordBody);
    return c.json(recordChecks(c.get('deps'), null, input), 201);
  })
  .post('/games/:ref/publish-checks', bodyLimit({ maxSize: 65536 }), async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    return c.json(recordChecks(deps, game.id, await parseBody(c, checkRecordBody)), 201);
  })
  .get('/release-checks', (c) => {
    requireOperator(c);
    const { rejectedBuildId } = parseQuery(c, releaseInventoryQuery);
    return c.json(releaseCheckInventory(c.get('deps'), rejectedBuildId));
  })
  .get('/release-checks/backfill', async (c) => {
    requireOperator(c);
    return c.json(await inspectReleaseBackfill(c.get('deps')));
  })
  .post('/release-checks/backfill', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    try {
      return c.json(await backfillReleases(deps, releaseRuntimeFor(deps)));
    } catch (error) {
      if (!(error instanceof ReleaseError)) throw error;
      return c.json({ error: error.code }, error.status);
    }
  })
  .get('/games/:ref/builds/:buildId/release-design', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const { rev } = parseQuery(c, releaseDesignQuery);
    try {
      return c.json(await releaseDesign(deps, releaseRuntimeFor(deps), game.id, c.req.param('buildId'), rev));
    } catch (error) {
      if (!(error instanceof ReleaseError)) throw error;
      return c.json({ error: error.code }, error.status);
    }
  })
  .post('/games/:ref/builds/:buildId/release-check', bodyLimit({ maxSize: 2048 }), async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const input = await parseBody(c, releaseCheckBody);
    try {
      return c.json(
        await applyReleaseCheck(deps, releaseRuntimeFor(deps), {
          gameId: game.id,
          buildId: c.req.param('buildId'),
          ...input,
        }),
      );
    } catch (error) {
      if (!(error instanceof ReleaseError)) throw error;
      return c.json({ error: error.code }, error.status);
    }
  })
  .get('/games/:ref/review-sha/:sha', (c) => {
    requireOperator(c);
    const game = gameFor(c.get('deps'), c.req.param('ref'));
    const sha = c.req.param('sha');
    if (!SHA.test(sha)) throw new HttpError(400, 'invalid_sha');
    const round = c
      .get('deps')
      .db.select({ id: schema.reviewRounds.id })
      .from(schema.reviewRounds)
      .where(and(eq(schema.reviewRounds.gameId, game.id), eq(schema.reviewRounds.sha, sha)))
      .get();
    return c.json({ recorded: round !== undefined });
  })
  // The Executor's link builder (#591): the short `/<slug>/review/<n>` path for one of the game's aiur decisions. A
  // decision not shown before takes the game's next number here, so the link it pushes is the one the inbox shows.
  .get('/games/:ref/reviews/:decisionId', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    if (game.slug === null) throw new HttpError(409, 'game_slug_missing');
    const number = reviewNumber(deps.db, game.id, c.req.param('decisionId'));
    return c.json({ number, path: reviewPath(game.slug, number) });
  })
  .post('/games/:ref/builds/:buildId/access', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const build = deps.db
      .select()
      .from(schema.builds)
      .where(
        and(
          eq(schema.builds.id, c.req.param('buildId')),
          eq(schema.builds.gameId, game.id),
          eq(schema.builds.status, 'tested'),
          eq(schema.builds.artifact, 'present'),
        ),
      )
      .get();
    if (!build || !(await isComplete(buildDir(deps.config.gamesRoot, game.id, build.id))))
      throw new HttpError(404, 'build_not_found');
    const grant = await issueGrant(deps, game.id, build.id, 'operator', c.req.raw.headers, 'operator');
    return c.json(
      { grant, url: `${deps.config.gamesOrigin.replace(/\/$/u, '')}/d/${game.id}/${build.id}/${grant}/` },
      200,
      { 'Cache-Control': 'no-store' },
    );
  })
  .get('/games/:ref/builds/:jobId', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const game = gameFor(deps, c.req.param('ref'));
    const jobId = c.req.param('jobId');
    const job = deps.db
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.gameId, game.id)))
      .get();
    if (!job || job.creatorId !== PUBLISH_ACTOR) throw new HttpError(404, 'publish_not_found');
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, jobId)).get();
    return c.json({
      state: job.state,
      buildId: job.state === 'done' && build ? build.id : null,
      ...(job.state === 'done' && build ? releaseOutcome(deps, build.id) : {}),
      ...(job.state === 'failed' && job.failureReasons
        ? { failureReasons: JSON.parse(job.failureReasons) as string[] }
        : {}),
    });
  })
  // The operator's host script builds the game and posts the same archive the daemon's hook uploads, so the publisher
  // reads one artifact shape. A second run with a newer SHA stages and publishes the next build.
  .post(
    '/games/:ref/builds',
    async (c, next) => {
      requireOperator(c);
      await next();
    },
    bodyLimit({
      maxSize: ARCHIVE_LIMITS.compressedBytes,
      onError: (c) => c.json({ error: { code: 'archive_too_large' } }, 413),
    }),
    async (c) => {
      const deps = c.get('deps');
      const game = gameFor(deps, c.req.param('ref'));
      const gitSha = c.req.header('x-gm-sha') ?? '';
      if (!SHA.test(gitSha)) return c.json({ error: { code: 'invalid_sha' } }, 400);
      const checkId = c.req.header('x-gm-check-id') ?? '';
      const archive = Buffer.from(await c.req.arrayBuffer());
      const hash = createHash('sha256').update(archive).digest('hex');
      if (checkId !== '' && !passedChecks(deps, checkId, game.id, gitSha, hash))
        return c.json({ error: { code: 'checks_required' } }, 422);
      const requestId = c.req.header('x-gm-request-id');
      if (requestId && !/^j_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(requestId))
        return c.json({ error: { code: 'invalid_request_id' } }, 400);
      const result = await publishArchive(deps, game, gitSha, archive, requestId, checkId);
      if (result.state === 'refused') {
        deps.log({ event: 'build_upload_refused', jobId: result.jobId, gameId: game.id, reason: result.reason });
        return c.json({ error: { code: result.reason } }, 422);
      }
      if (result.state === 'done') {
        deps.db
          .update(schema.builds)
          .set({ prototypeReviewState: 'pending' })
          .where(and(eq(schema.builds.id, result.buildId), eq(schema.builds.prototypeReviewState, 'none')))
          .run();
        return c.json(
          {
            state: 'done',
            jobId: result.jobId,
            buildId: result.buildId,
            ...releaseOutcome(deps, result.buildId),
          },
          201,
        );
      }
      return c.json({ ...result, state: 'failed' }, 422);
    },
  );

export default routes;
