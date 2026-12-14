import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

import { Hono, type Context } from 'hono';
import type { BlobHash } from '@ogm/blob-store';
import {
  ReviewSubmission,
  phaseEffort,
  type ReviewTrack,
  type ReviewSubmission as ReviewSubmissionType,
} from '@ogm/contracts';
import { bodyLimit } from 'hono/body-limit';

import type { ApiBindings } from '../app/types.js';
import {
  hookSecretFiles,
  hookSecretGame,
  managedTicketAccess,
  type HookDaemonResolver,
  type HookGameResolver,
  type TicketAccess,
} from '../internal/bundle.js';
import { ticketJobResolver } from '../internal/ticket-job.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { createPreview, listEditorPreviews, submitReviewRound } from '../previews/store.js';
import { getRound } from '../review-rounds/store.js';
import { isCaptureWithAudio, isReviewAudio } from '../review-rounds/audio.js';
import { isReviewStill } from '../review-rounds/still.js';
import { readTrack, reviewCheckout } from '../review-rounds/tracks.js';
import { phaseOwner } from '../review-rounds/owners.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { logReviewPublish } from '../review-rounds/feed-log.js';
import { BuildCacheError } from './cache-plan.js';
import { checkRecordBody, passedChecks, recordChecks } from './check-records.js';
import { parseBody } from '../app/validate.js';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { awaitsBuild, isPublishing, publishStaged, runCompleted, stageArtifact } from './publish.js';
import { ARCHIVE_LIMITS, BadArchive } from './untar.js';

// The game repo's `before_remove` hook uploads its sandboxed build here with its daemon's hook secret.
export const prefix = '/internal';

const SHA = /^[0-9a-f]{40}$/u;

export function buildRoutes(opts: {
  daemonForSecret: HookDaemonResolver;
  gameForSecret?: HookGameResolver;
  ticketAccess?: TicketAccess;
  trackFor?: (checkout: string, gamePath: string, sha: string, track: string) => Promise<ReviewTrack>;
  authorizedAudio?: ReadonlySet<string>;
  authorizedLive?: boolean;
  publishLog?: typeof logReviewPublish;
  submitReview?: (
    deps: import('../app/types.js').AppDeps,
    gameId: string,
    submission: ReviewSubmissionType,
    effort: NonNullable<import('../review-rounds/store.js').NewReviewRound['effort']>,
    audioVerified: boolean,
  ) => Promise<{ id: string; round: number }>;
}) {
  // Who is uploading for which job: a response refuses the upload before any body is read.
  async function admit(c: Context<ApiBindings>) {
    const deps = c.get('deps');
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
    const repo = bearer ? await opts.daemonForSecret(bearer[1]!, deps) : null;
    if (!repo) return c.json({ error: { code: 'unauthenticated' } }, 401);
    const resolver = deps.registry.ticketJobResolver ?? (opts.gameForSecret ? ticketJobResolver(deps.db) : null);
    const job = resolver ? await resolver(repo, c.req.param('identifier') ?? '') : null;
    if (!job || job.repo.toLowerCase() !== repo.toLowerCase()) return c.json({ error: { code: 'not_found' } }, 404);
    let daemonSlug: string | undefined;
    if (opts.gameForSecret) {
      const identity = bearer ? await opts.gameForSecret(bearer[1]!, deps) : null;
      const target = deps.db
        .select({ gameId: schema.jobs.gameId })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, job.jobId))
        .get();
      const daemon = target && reviewDaemonForGame(deps.db, target.gameId);
      if (
        !identity ||
        !daemon ||
        identity.slug !== daemon.slug ||
        identity.repo.toLowerCase() !== daemon.repo.toLowerCase()
      )
        return c.json({ error: { code: 'not_found' } }, 404);
      daemonSlug = identity.slug;
    }
    if (opts.ticketAccess) {
      const slug = await opts.ticketAccess(
        c.req.header('x-ogm-preview-token') ?? '',
        c.req.header('x-ogm-workspace') ?? '',
        repo,
        c.req.param('identifier') ?? '',
        deps,
      );
      if (!slug || !daemonSlug || slug !== daemonSlug) return c.json({ error: { code: 'not_found' } }, 404);
    }
    if (!awaitsBuild(deps, job.jobId) || isPublishing(job.jobId)) {
      return c.json({ error: { code: 'job_not_awaiting_build' } }, 409);
    }
    const gitSha = c.req.header('x-gm-sha') ?? '';
    if (!SHA.test(gitSha)) return c.json({ error: { code: 'invalid_sha' } }, 400);
    return { jobId: job.jobId, gitSha, repo };
  }

  return new Hono<ApiBindings>()
    .get('/jobs/by-ticket/:identifier/publish-context', async (c) => {
      const admitted = await admit(c);
      if (admitted instanceof Response) return admitted;
      const game = c
        .get('deps')
        .db.select({ path: schema.games.githubPath, visibility: schema.games.repoVisibility, slug: schema.games.slug })
        .from(schema.jobs)
        .innerJoin(schema.games, eq(schema.jobs.gameId, schema.games.id))
        .where(eq(schema.jobs.id, admitted.jobId))
        .get();
      if (!game) return c.json({ error: { code: 'not_found' } }, 404);
      const repositoryHash = createHash('sha256').update(admitted.repo.toLowerCase()).digest('hex');
      return c.json({ path: game.path, visibility: game.visibility, slug: game.slug, repositoryHash });
    })
    .post('/jobs/by-ticket/:identifier/publish-checks', bodyLimit({ maxSize: 65536 }), async (c) => {
      const admitted = await admit(c);
      if (admitted instanceof Response) return admitted;
      const deps = c.get('deps');
      const input = await parseBody(c, checkRecordBody);
      if (input.gitSha !== admitted.gitSha) return c.json({ error: { code: 'invalid_sha' } }, 400);
      const job = deps.db
        .select({ gameId: schema.jobs.gameId })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, admitted.jobId))
        .get();
      if (!job) return c.json({ error: { code: 'not_found' } }, 404);
      return c.json(recordChecks(deps, job.gameId, input), 201);
    })
    .post(
      '/jobs/by-ticket/:identifier/build',
      async (c, next) => {
        const admitted = await admit(c);
        if (admitted instanceof Response) return admitted;
        await next();
      },
      // Caps the body even when a chunked upload carries no Content-Length.
      bodyLimit({
        maxSize: ARCHIVE_LIMITS.compressedBytes,
        onError: (c) => c.json({ error: { code: 'archive_too_large' } }, 413),
      }),
      async (c) => {
        const deps = c.get('deps');
        const admitted = await admit(c);
        if (admitted instanceof Response) return admitted;
        const { jobId, gitSha } = admitted;
        const job = deps.db
          .select({ gameId: schema.jobs.gameId })
          .from(schema.jobs)
          .where(eq(schema.jobs.id, jobId))
          .get();
        const checkId = c.req.header('x-gm-check-id') ?? '';
        const archive = Buffer.from(await c.req.arrayBuffer());
        const hash = createHash('sha256').update(archive).digest('hex');
        // Older daemon hooks still deliver editor builds during rollout. Only a build with a
        // passing record may advance the public release pointer in publishStaged.
        if (!job || (checkId !== '' && !passedChecks(deps, checkId, job.gameId, gitSha, hash)))
          return c.json({ error: { code: 'checks_required' } }, 422);
        try {
          await stageArtifact(deps, jobId, gitSha, archive, checkId);
        } catch (error) {
          if (error instanceof BadArchive) {
            deps.db
              .update(schema.publishChecks)
              .set({ publishResult: 'failed' })
              .where(eq(schema.publishChecks.id, checkId))
              .run();
            // The job keeps waiting: a later good upload can still land, else the sweep fails it after the grace.
            deps.log({ event: 'build_upload_refused', jobId, reason: error.message });
            return c.json({ error: { code: error.message } }, 422);
          }
          throw error;
        }

        // The upload can land before or after Aiur reports the merge; whichever comes second publishes.
        const outcome = runCompleted(deps, jobId) ? await publishStaged(deps, jobId) : null;
        return c.json(outcome ?? { state: 'staged' }, !outcome ? 202 : outcome.state === 'done' ? 201 : 422);
      },
    )
    .post(
      '/games/:ref/previews/:identifier',
      async (c, next) => {
        const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
        const deps = c.get('deps');
        const daemon = bearer && opts.gameForSecret ? await opts.gameForSecret(bearer[1]!, deps) : null;
        if (!daemon) return c.json({ error: { code: 'unauthenticated' } }, 401);
        const game = findGameBySlugOrId(deps.db, c.req.param('ref'));
        if (
          !game?.githubOwner ||
          !game.githubRepo ||
          findGameBySlugOrId(deps.db, daemon.slug)?.id !== game.id ||
          `${game.githubOwner}/${game.githubRepo}`.toLowerCase() !== daemon.repo.toLowerCase()
        )
          return c.json({ error: { code: 'not_found' } }, 404);
        await next();
      },
      bodyLimit({
        maxSize: ARCHIVE_LIMITS.compressedBytes,
        onError: (c) => c.json({ error: { code: 'archive_too_large' } }, 413),
      }),
      async (c) => {
        const deps = c.get('deps');
        const game = findGameBySlugOrId(deps.db, c.req.param('ref'))!;
        const sha = c.req.header('x-gm-sha') ?? '';
        if (!SHA.test(sha)) return c.json({ error: { code: 'invalid_sha' } }, 400);
        const branchId = c.req.header('x-gm-branch') ?? 'main';
        if (!/^[A-Za-z0-9_-]{1,200}$/u.test(branchId)) return c.json({ error: { code: 'invalid_branch' } }, 400);
        try {
          const preview = await createPreview(
            deps,
            game.id,
            c.req.param('identifier'),
            sha,
            Buffer.from(await c.req.arrayBuffer()),
            branchId,
          );
          return c.json({ gameId: preview.gameId, buildId: preview.buildId }, 201);
        } catch (error) {
          if (error instanceof BadArchive && error.message === 'review_ticket_held')
            return c.json({ error: { code: 'review_ticket_held' } }, 409);
          if (error instanceof BadArchive && error.message === 'review_hold_unavailable')
            return c.json({ error: { code: 'review_hold_unavailable' } }, 503);
          if (error instanceof BadArchive || error instanceof BuildCacheError)
            return c.json({ error: { code: error.message } }, 422);
          throw error;
        }
      },
    )
    .post('/games/:ref/review-rounds', bodyLimit({ maxSize: 65536 }), async (c) => {
      const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
      const deps = c.get('deps');
      const daemon = bearer && opts.gameForSecret ? await opts.gameForSecret(bearer[1]!, deps) : null;
      if (!daemon) return c.json({ error: { code: 'unauthenticated' } }, 401);
      const game = findGameBySlugOrId(deps.db, c.req.param('ref'));
      if (
        !game?.githubOwner ||
        !game.githubRepo ||
        findGameBySlugOrId(deps.db, daemon.slug)?.id !== game.id ||
        `${game.githubOwner}/${game.githubRepo}`.toLowerCase() !== daemon.repo.toLowerCase()
      )
        return c.json({ error: { code: 'not_found' } }, 404);
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: { code: 'invalid_body' } }, 400);
      }
      const parsed = ReviewSubmission.safeParse(body);
      if (!parsed.success) return c.json({ error: { code: 'invalid_round', details: parsed.error.issues } }, 400);
      const builds = parsed.data.media.filter((media) => media.kind === 'build');
      if (
        builds.some((build) => build.ref.startsWith('live-')) &&
        (!opts.authorizedLive || builds.length !== 1 || builds[0]!.ref !== `live-${parsed.data.id}`)
      )
        return c.json({ error: { code: 'preview_not_found' } }, 422);
      const daemonRow = reviewDaemonForGame(deps.db, game.id);
      if (game.githubPath == null || (!daemonRow && !(opts.authorizedLive && opts.trackFor)))
        return c.json({ error: { code: 'track_checkout_unavailable' } }, 503);
      let track: ReviewTrack;
      try {
        track = await (opts.trackFor ?? readTrack)(
          opts.trackFor
            ? (daemonRow?.checkoutPath ?? '')
            : await reviewCheckout(daemonRow!.checkoutPath, parsed.data.ticket, daemonRow!.repo),
          game.githubPath,
          parsed.data.sha,
          parsed.data.track,
        );
      } catch {
        return c.json({ error: { code: 'track_not_found' } }, 422);
      }
      if (
        track.category !== parsed.data.category ||
        !track.phases.some((phase) => phase.id === parsed.data.phase) ||
        phaseOwner(deps.db, game.id, track, parsed.data.phase) !== parsed.data.ticket
      )
        return c.json({ error: { code: 'track_owner_mismatch' } }, 422);
      const audioItems = parsed.data.media.filter((media) => media.kind === 'audio');
      if (audioItems.length && (parsed.data.category !== 'sound' || parsed.data.phase !== 'mock'))
        return c.json({ error: { code: 'review_media_invalid' } }, 422);
      for (const audio of audioItems) {
        const existing = getRound(deps.db, game.id, parsed.data.id);
        if (
          !opts.authorizedAudio?.has(audio.ref) &&
          !(existing?.audioVerified && existing.media === JSON.stringify(parsed.data.media))
        )
          return c.json({ error: { code: 'review_media_invalid' } }, 422);
        if (!(await isReviewAudio(deps.blobStore, audio.ref)))
          return c.json({ error: { code: 'review_media_invalid' } }, 422);
      }
      if (
        (parsed.data.category === 'art' ||
          (parsed.data.category === 'gameplay' && (parsed.data.phase === 'mock' || opts.authorizedLive))) &&
        !getRound(deps.db, game.id, parsed.data.id)
      ) {
        const assets = parsed.data.media.filter((media) => media.kind === 'still' || media.kind === 'clip');
        for (const asset of assets) {
          if (!/^sha256:[0-9a-f]{64}$/u.test(asset.ref))
            return c.json({ error: { code: 'review_media_invalid' } }, 422);
          const ref = await deps.blobStore.head(asset.ref as BlobHash);
          if (
            !ref ||
            (asset.kind === 'still' ? !(await isReviewStill(deps.blobStore, asset.ref)) : ref.mime !== 'video/mp4')
          )
            return c.json({ error: { code: 'review_media_invalid' } }, 422);
        }
      }
      if (parsed.data.category === 'sound' && !getRound(deps.db, game.id, parsed.data.id)) {
        const clips = parsed.data.media.filter((media) => media.kind === 'clip' && media.hasAudio);
        let valid = audioItems.length > 0;
        for (const clip of clips) {
          if (await isCaptureWithAudio(deps.blobStore, clip.ref)) {
            valid = true;
            break;
          }
        }
        if (!valid) return c.json({ error: { code: 'sound_capture_required' } }, 422);
      }
      if (
        parsed.data.category === 'gameplay' &&
        parsed.data.media.some((media) => media.kind === 'build') &&
        !getRound(deps.db, game.id, parsed.data.id) &&
        !(
          opts.authorizedLive &&
          parsed.data.media.filter((media) => media.kind === 'build').length === 1 &&
          parsed.data.media.some((media) => media.kind === 'build' && media.ref === `live-${parsed.data.id}`)
        )
      ) {
        const previews = await listEditorPreviews(deps, game.id);
        const builds = parsed.data.media.filter((media) => media.kind === 'build');
        if (
          !builds.some((build) =>
            previews.some(
              (preview) =>
                preview.buildId === build.ref &&
                preview.ticket === parsed.data.ticket &&
                preview.sha === parsed.data.sha,
            ),
          )
        )
          return c.json({ error: { code: 'preview_not_found' } }, 422);
      }
      try {
        const index = track.phases.findIndex((phase) => phase.id === parsed.data.phase);
        const effort = phaseEffort(track.phases[index]!, index);
        const wasPublished = getRound(deps.db, game.id, parsed.data.id) !== undefined;
        if (!wasPublished) {
          try {
            if (!deps.registry.reviewHold) throw new Error('review_hold_unavailable');
            if (await deps.registry.reviewHold(`${game.githubOwner}/${game.githubRepo}`, parsed.data.ticket))
              return c.json({ error: { code: 'review_ticket_held' } }, 409);
          } catch {
            return c.json({ error: { code: 'review_hold_unavailable' } }, 503);
          }
        }
        const round = await (opts.submitReview ?? submitReviewRound)(
          deps,
          game.id,
          parsed.data,
          effort,
          audioItems.length > 0,
        );
        // Preserve the validated committed track after a live workspace is removed.
        if (getRound(deps.db, game.id, round.id)) {
          const key = `review:track:${round.id}`;
          const value = JSON.stringify(track);
          const existing = deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
          if (existing && existing.value !== value) throw new Error('review_track_conflict');
          deps.db.insert(schema.appMeta).values({ key, value }).onConflictDoNothing().run();
        }
        if (!wasPublished)
          await (opts.publishLog ?? logReviewPublish)(
            game.id,
            { ticket: parsed.data.ticket, id: round.id, postedAt: new Date().toISOString() },
            deps.log,
            deps.reviewLogPath,
          );
        return c.json({ id: round.id, round: round.round }, 201);
      } catch (error) {
        if (error instanceof Error && error.message === 'review_ticket_held')
          return c.json({ error: { code: 'review_ticket_held' } }, 409);
        if (error instanceof Error && error.message === 'review_hold_unavailable')
          return c.json({ error: { code: 'review_hold_unavailable' } }, 503);
        if (error instanceof Error && error.message === 'preview_not_found')
          return c.json({ error: { code: 'preview_not_found' } }, 422);
        if (
          error instanceof Error &&
          ['review_submission_conflict', 'review_build_already_used', 'review_phase_not_ready'].includes(error.message)
        )
          return c.json({ error: { code: error.message } }, 409);
        throw error;
      }
    });
}

export default buildRoutes({
  daemonForSecret: hookSecretFiles(homedir()),
  gameForSecret: hookSecretGame(homedir()),
  ticketAccess: managedTicketAccess(homedir()),
});
