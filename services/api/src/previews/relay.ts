import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, readdir, readlink, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { Readable } from 'node:stream';

import { schema } from '@ogm/db';
import { ReviewSubmission } from '@ogm/contracts';
import { liveWorkspaceReady } from './live-workspace.js';

import type { AppDeps } from '../app/types.js';
import { ARCHIVE_LIMITS } from '../builds/untar.js';
import { mintPreviewToken, verifyPreviewToken } from '../builds/preview-token.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { hookPreviewToken } from '../internal/bundle.js';
import { assertReviewMayPost, createPreview } from './store.js';
import { submitRelayedReview } from '../review-rounds/relay.js';
import { submitPublishedRelay } from '../review-rounds/published-relay.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { readLiveTrack, readTrack, reviewCheckout } from '../review-rounds/tracks.js';
import { phaseOwner } from '../review-rounds/owners.js';
import { latestPublishedPrototypeRound, submitRound } from '../review-rounds/store.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { plannerRequest } from './new-game.js';
import { newGameContext } from '../new-game/context.js';
import { gameLogoSelection } from '../new-game/game-logos.js';
import { readBlob } from '../build-chat/attachments.js';
import { admitPlannerChild, plannerChildStatus } from './planner-child.js';
import { HttpError } from '../app/errors.js';
import { AdmissionRefused } from '../jobs/admission.js';
import { plannerAnswers } from '../job-commands/planner-answers.js';
import { plannerCheckpointBranch } from './planner-base.js';
import { and, eq, sql } from 'drizzle-orm';
import type { PreviewTicketVerifier } from './ticket.js';

const exec = promisify(execFile);
const requestName = /^[0-9a-f-]{36}\.json$/u;
const SCAN_INTERVAL_MS = 2_000;
const SCAN_LOG_INTERVAL_MS = 60_000;
const SHA = /^[0-9a-f]{40}$/u;
const ticketPattern = /^[1-9]\d{0,15}$/u;
const branchPattern = /^[A-Za-z0-9_-]{1,200}$/u;
const reviewErrors = new Set([
  'invalid_request',
  'unauthorized',
  'game_mismatch',
  'unsafe_file',
  'track_not_found',
  'track_read_failed',
  'track_checkout_unavailable',
  'track_owner_mismatch',
  'live_build_unavailable',
  'review_media_size_invalid',
  'review_media_invalid',
  'invalid_prototype_review',
  'published_build_not_found',
  'review_submission_refused',
  'review_submission_invalid',
  'review_submission_conflict',
  'review_build_already_used',
  'review_phase_not_ready',
  'review_preflight_failed',
  'preview_not_found',
  'invalid_round',
  'sound_capture_required',
  'not_found',
  'unauthenticated',
  'invalid_body',
]);

const refreshAttempts = new Map<string, number>();
type Request = {
  state: string;
  token: string;
  ticket: string;
  slug: string;
  sha: string;
  branch: string;
  kind?: string;
  submission?: unknown;
  attachments?: unknown;
  attachment?: string;
  child?: unknown;
  childKey?: string;
  plannerBranch?: string;
};
type RepoGrant = { repo: string; ticket: string; game: string; grant: string; secret: string; workspace: string };

// Check the opened descriptor, not only the path: workers control every workspace directory.
async function openWithin(file: string, directory: string, flags: number) {
  const handle = await open(file, flags | constants.O_NOFOLLOW);
  try {
    const actual = await readlink(`/proc/self/fd/${handle.fd}`);
    const stat = await handle.stat();
    if (!actual.startsWith(directory + sep) || !stat.isFile() || stat.nlink !== 1) throw new Error('unsafe_file');
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function processRequest(
  deps: AppDeps,
  home: string,
  dir: string,
  filename: string,
  verifyTicket: PreviewTicketVerifier,
  repoGrant?: RepoGrant,
): Promise<void> {
  let request;
  let directory;
  let response;
  try {
    directory = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    if ((await readlink(`/proc/self/fd/${directory.fd}`)) !== dir) return;
    request = await openWithin(join(dir, filename), dir, constants.O_RDONLY);
    if ((await request.stat()).size > 65536) return;
    const requestBuffer = Buffer.alloc(65537);
    const requestRead = await request.read(requestBuffer, 0, requestBuffer.length, 0);
    if (requestRead.bytesRead > 65536) return;
    const data = JSON.parse(requestBuffer.subarray(0, requestRead.bytesRead).toString('utf8')) as Request;
    if (data.state !== 'pending') return;
    response = await open(
      `/proc/self/fd/${directory.fd}/${filename.replace(/\.json$/u, '.response')}`,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    let result: Record<string, string | number>;
    let mismatchGame: string | undefined;
    try {
      if (
        typeof data.token !== 'string' ||
        typeof data.ticket !== 'string' ||
        !ticketPattern.test(data.ticket) ||
        !Number.isSafeInteger(Number(data.ticket)) ||
        typeof data.slug !== 'string' ||
        typeof data.sha !== 'string' ||
        !SHA.test(data.sha) ||
        typeof data.branch !== 'string' ||
        !branchPattern.test(data.branch)
      )
        throw new Error('invalid_request');
      const game = findGameBySlugOrId(deps.db, data.slug);
      const workspace = join(dir, '..', '..');
      let authorized = false;
      let tokenGame: string | undefined;
      if (repoGrant) {
        const claims = verifyPreviewToken(data.token, repoGrant.secret);
        if (
          claims &&
          claims.ticket === data.ticket &&
          claims.game === repoGrant.game &&
          claims.ticket === repoGrant.ticket &&
          claims.grant === repoGrant.grant &&
          workspace === repoGrant.workspace
        )
          tokenGame = claims.game;
        authorized =
          !!claims &&
          claims.ticket === data.ticket &&
          claims.game === data.slug &&
          claims.game === repoGrant.game &&
          claims.ticket === repoGrant.ticket &&
          claims.grant === repoGrant.grant &&
          workspace === repoGrant.workspace &&
          !!game?.githubOwner &&
          !!game.githubRepo &&
          `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === repoGrant.repo;
      } else {
        const identity = await hookPreviewToken(home)(data.token, deps);
        const workspaceHash = createHash('sha256').update(workspace).digest('hex');
        const grantFile = identity
          ? join(home, '.config/ogm/daemons', identity.slug, 'preview-grants', `${workspaceHash}.json`)
          : '';
        const grant = identity
          ? await readFile(grantFile, 'utf8').then(
              (text) => JSON.parse(text) as { ticket?: string; grant?: string },
              () => null,
            )
          : null;
        if (
          identity &&
          identity.ticket === data.ticket &&
          grant &&
          grant.ticket === identity.ticket &&
          grant.grant === identity.grant
        )
          tokenGame = identity.game;
        authorized =
          !!identity &&
          identity.ticket === data.ticket &&
          identity.game === data.slug &&
          !!grant &&
          grant.ticket === identity.ticket &&
          grant.grant === identity.grant &&
          !!game?.githubOwner &&
          !!game.githubRepo &&
          findGameBySlugOrId(deps.db, identity.slug)?.id === game.id &&
          `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === identity.repo.toLowerCase();
      }
      if (data.kind === 'review' && tokenGame && tokenGame !== data.slug) {
        if (!/^[A-Za-z0-9_-]{1,200}$/u.test(data.slug)) throw new Error('invalid_request');
        mismatchGame = tokenGame;
        throw new Error('game_mismatch');
      }
      if (
        !authorized ||
        !game ||
        !game.githubOwner ||
        !game.githubRepo ||
        !(await verifyTicket(`${game.githubOwner}/${game.githubRepo}`, data.ticket, data.slug, !!repoGrant))
      )
        throw new Error('unauthorized');
      if (data.kind === 'game-logo') {
        const logo = await gameLogoSelection(deps, game);
        const bytes = logo?.status === 'ready' && (await readBlob(deps.blobStore, logo.hash));
        const result = bytes
          ? { data: bytes.toString('base64') }
          : logo
            ? { status: logo.status === 'pending' ? 'pending' : 'failed' }
            : null;
        await response.writeFile(Buffer.from(JSON.stringify({ state: 'done', result })));
        return;
      }
      if (data.kind === 'planner-worker-context') {
        const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
        const job = deps.db
          .select({
            id: schema.jobs.id,
            plan: schema.jobs.plan,
            key: schema.jobs.idempotencyKey,
            state: schema.jobs.state,
          })
          .from(schema.jobTickets)
          .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobTickets.jobId))
          .where(
            and(
              eq(schema.jobTickets.issueNumber, Number(data.ticket)),
              sql`lower(${schema.jobTickets.repo}) = ${repo}`,
              eq(schema.jobs.gameId, game.id),
            ),
          )
          .get();
        if (!job?.key?.startsWith('planner:')) {
          await response.writeFile(Buffer.from(JSON.stringify({ state: 'done', result: { plannerChild: false } })));
          return;
        }
        if (!['admitted', 'filed', 'running', 'paused_budget'].includes(job.state))
          throw new HttpError(409, 'planner_child_not_admitted');
        const base = (JSON.parse(job.plan) as { _plannerBase?: unknown })._plannerBase;
        if (
          !base ||
          typeof base !== 'object' ||
          !('branch' in base) ||
          !('sha' in base) ||
          typeof base.branch !== 'string' ||
          typeof base.sha !== 'string' ||
          !SHA.test(base.sha)
        )
          throw new Error('invalid_planner_base');
        const answers = plannerAnswers(deps.db, deps.sqlite, { jobId: job.id, gameId: game.id });
        await response.writeFile(
          Buffer.from(JSON.stringify({ state: 'done', result: { plannerChild: true, base, answers } })),
        );
        return;
      }
      if (
        ['new-game-context', 'new-game-attachment', 'new-game-child', 'new-game-child-status'].includes(data.kind ?? '')
      ) {
        const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
        const requestId = plannerRequest(deps.db, repo, Number(data.ticket), game.id);
        if (!requestId) throw new Error('unauthorized');
        if (data.kind === 'new-game-child' || data.kind === 'new-game-child-status') {
          let childResult;
          if (data.kind === 'new-game-child') {
            const base = { branch: data.plannerBranch ?? '', sha: data.sha };
            if (
              !deps.registry.plannerBaseVerifier ||
              !(await deps.registry.plannerBaseVerifier(
                repo,
                workspace,
                data.slug,
                base,
                typeof data.child === 'object' && data.child !== null && 'decisions' in data.child
                  ? data.child.decisions
                  : undefined,
              ))
            )
              throw new HttpError(409, 'invalid_planner_base');
            childResult = await admitPlannerChild(deps, requestId, data.child, {
              ...base,
              branch: plannerCheckpointBranch(base.sha),
            });
          } else childResult = plannerChildStatus(deps, requestId, data.childKey ?? '');
          await response.writeFile(Buffer.from(JSON.stringify({ state: 'done', result: childResult })));
          return;
        }
        const access = await newGameContext(deps, requestId);
        if (!access) throw new Error('unauthorized');
        let result: unknown = access.context;
        if (data.kind === 'new-game-attachment') {
          const attachment = data.attachment && (await access.readAttachment(data.attachment));
          if (!attachment || !plannerRequest(deps.db, repo, Number(data.ticket), game.id))
            throw new Error('unauthorized');
          result = { id: data.attachment, data: attachment.bytes.toString('base64') };
        }
        await response.writeFile(Buffer.from(JSON.stringify({ state: 'done', result })));
        return;
      }
      if (data.kind === 'review-changed') {
        const id =
          data.submission && typeof data.submission === 'object' && 'id' in data.submission ? data.submission.id : null;
        const prNumber =
          data.submission && typeof data.submission === 'object' && 'prNumber' in data.submission
            ? data.submission.prNumber
            : null;
        if (typeof id !== 'string' || typeof prNumber !== 'number' || !Number.isSafeInteger(prNumber) || prNumber < 1)
          throw new Error('invalid_request');
        if (/^preview-[0-9a-f-]{36}$/u.test(id)) {
          const stored = deps.db
            .select()
            .from(schema.appMeta)
            .where(eq(schema.appMeta.key, `review:preview-verdict:${id}`))
            .get();
          let verdict: { gameId?: unknown; ticket?: unknown; reReview?: unknown; at?: unknown } | undefined;
          try {
            verdict = stored ? (JSON.parse(stored.value) as typeof verdict) : undefined;
          } catch {
            throw new Error('review_completion_refused');
          }
          if (!verdict || verdict.gameId !== game.id || verdict.ticket !== data.ticket || verdict.reReview !== false)
            throw new Error('review_completion_refused');
          const { stdout } = await exec('git', ['-C', workspace, 'rev-parse', 'HEAD'], { timeout: 15000 });
          if (stdout.trim() !== data.sha) throw new Error('review_completion_commit_invalid');
          deps.db.transaction((tx) => {
            const latest = tx
              .select()
              .from(schema.appMeta)
              .where(eq(schema.appMeta.key, `review:latest-preview:${game.id}:${data.ticket}`))
              .get();
            if (latest?.value !== id) throw new Error('review_completion_refused');
            if (
              typeof verdict.at !== 'string' ||
              tx
                .select()
                .from(schema.reviewRounds)
                .where(and(eq(schema.reviewRounds.gameId, game.id), eq(schema.reviewRounds.ticket, data.ticket)))
                .all()
                .some((round) => round.postedAt >= (verdict.at as string))
            )
              throw new Error('review_completion_refused');
            const prKey = `review:changed-pr:${id}:${data.ticket}`;
            const oldPr = tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, prKey)).get();
            if (oldPr && oldPr.value !== String(prNumber)) throw new Error('review_completion_refused');
            tx.insert(schema.appMeta)
              .values({ key: prKey, value: String(prNumber) })
              .onConflictDoNothing()
              .run();
            tx.insert(schema.appMeta)
              .values({ key: `review:changed:${id}:${data.ticket}`, value: data.sha })
              .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: data.sha } })
              .run();
          });
          await response.writeFile(Buffer.from(JSON.stringify({ state: 'done' })));
          return;
        }
        const round = deps.db
          .select()
          .from(schema.reviewRounds)
          .where(and(eq(schema.reviewRounds.id, id), eq(schema.reviewRounds.gameId, game.id)))
          .get();
        if (!round || round.verdict !== 'needs_work' || round.reReview !== false)
          throw new Error('review_completion_refused');
        const published = round.track === 'prototype-publish';
        const sourceTickets: unknown = published ? JSON.parse(round.sourceTickets) : [];
        if (published) {
          if (
            !Array.isArray(sourceTickets) ||
            !sourceTickets.includes(data.ticket) ||
            latestPublishedPrototypeRound(deps.db, game.id)?.id !== round.id
          )
            throw new Error('review_completion_refused');
          const intent = deps.db
            .select()
            .from(schema.reviewDispatchIntents)
            .where(eq(schema.reviewDispatchIntents.roundId, id))
            .get();
          if (!intent || !['delivered', 'consumed'].includes(intent.state))
            throw new Error('review_completion_refused');
        } else if (round.ticket !== data.ticket || !round.consumedByRun) throw new Error('review_completion_refused');
        const latest = deps.db
          .select()
          .from(schema.reviewRounds)
          .where(
            and(
              eq(schema.reviewRounds.gameId, game.id),
              eq(schema.reviewRounds.ticket, data.ticket),
              eq(schema.reviewRounds.track, round.track),
              eq(schema.reviewRounds.phase, round.phase),
            ),
          )
          .all()
          .sort((a, b) => b.round - a.round)[0];
        if (!published && latest?.id !== round.id) throw new Error('review_completion_refused');
        const changedKey = `review:changed:${id}:${data.ticket}`;
        const priorSha = published
          ? deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, changedKey)).get()?.value
          : round.changedPerNotesSha;
        const settled = deps.db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:changed-advance:${id}`))
          .get();
        const transitioning = deps.db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:changed-transition:${id}`))
          .get();
        if ((settled || transitioning) && priorSha !== data.sha) throw new Error('review_completion_refused');
        try {
          const { stdout } = await exec('git', ['-C', workspace, 'rev-parse', 'HEAD'], { timeout: 15000 });
          const head = stdout.trim();
          if (head !== data.sha) throw new Error('head_mismatch');
        } catch {
          throw new Error('review_completion_commit_invalid');
        }
        const trackKey = `review:track:${id}`;
        let recoveredTrack: string | undefined;
        if (!published && !deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, trackKey)).get()) {
          if (game.githubPath == null) throw new Error('review_track_unavailable');
          const track = await readTrack(workspace, game.githubPath, round.sha, round.track);
          if (
            track.category !== round.category ||
            !track.phases.some((phase) => phase.id === round.phase) ||
            phaseOwner(deps.db, game.id, track, round.phase) !== data.ticket
          )
            throw new Error('review_track_unavailable');
          recoveredTrack = JSON.stringify(track);
        }
        deps.db.transaction((tx) => {
          if (recoveredTrack)
            tx.insert(schema.appMeta).values({ key: trackKey, value: recoveredTrack }).onConflictDoNothing().run();
          const currentSha = published
            ? tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, changedKey)).get()?.value
            : tx.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, id)).get()?.changedPerNotesSha;
          const transition = tx
            .select()
            .from(schema.appMeta)
            .where(eq(schema.appMeta.key, `review:changed-transition:${id}`))
            .get();
          const complete = tx
            .select()
            .from(schema.appMeta)
            .where(eq(schema.appMeta.key, `review:changed-advance:${id}`))
            .get();
          if (currentSha !== priorSha || ((transition || complete) && currentSha !== data.sha))
            throw new Error('review_completion_refused');
          const prKey = `review:changed-pr:${id}:${data.ticket}`;
          const existingPr = tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, prKey)).get();
          if (existingPr && existingPr.value !== String(prNumber)) throw new Error('review_completion_refused');
          tx.insert(schema.appMeta)
            .values({ key: prKey, value: String(prNumber) })
            .onConflictDoNothing()
            .run();
          if (published) {
            tx.insert(schema.appMeta)
              .values({ key: changedKey, value: data.sha })
              .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: data.sha } })
              .run();
          } else {
            tx.update(schema.reviewRounds)
              .set({ changedPerNotesSha: data.sha })
              .where(eq(schema.reviewRounds.id, id))
              .run();
          }
        });
        await response.writeFile(Buffer.from(JSON.stringify({ state: 'done' })));
        return;
      }
      if (data.kind === 'review') {
        if (
          !data.submission ||
          typeof data.submission !== 'object' ||
          !('ticket' in data.submission) ||
          data.submission.ticket !== data.ticket ||
          !('sha' in data.submission) ||
          data.submission.sha !== data.sha
        )
          throw new Error('invalid_request');
        const submission = ReviewSubmission.safeParse(data.submission);
        const attachments = data.attachments ?? [];
        if (!submission.success || !Array.isArray(attachments)) throw new Error('invalid_request');
        const liveBuilds = submission.data.media.filter(
          (item) => item.kind === 'build' && item.ref.startsWith('live-'),
        );
        let authorizedLive = false;
        if (liveBuilds.length) {
          if (
            !repoGrant ||
            liveBuilds.length !== 1 ||
            liveBuilds[0]!.ref !== `live-${submission.data.id}` ||
            game.githubPath == null
          )
            throw new Error('invalid_request');
          if (!(await liveWorkspaceReady(workspace, game.githubPath))) throw new Error('live_build_unavailable');
          authorizedLive = true;
        }
        const published = submission.data.track === 'prototype-publish';
        if (published && !submission.data.sourceTickets && submission.data.ticket !== 'publish')
          submission.data.sourceTickets = [submission.data.ticket];
        const daemon = reviewDaemonForGame(deps.db, game.id);
        if (game.githubPath == null || (!published && !daemon && !authorizedLive)) throw new Error('invalid_request');
        const track = published
          ? undefined
          : await (
              authorizedLive
                ? readLiveTrack(workspace, game.githubPath, submission.data)
                : reviewCheckout(daemon!.checkoutPath, submission.data.ticket, daemon!.repo)
                    .catch(() => {
                      throw new Error('track_checkout_unavailable');
                    })
                    .then((checkout) => readTrack(checkout, game.githubPath!, data.sha, submission.data.track))
            ).catch((error: unknown) => {
              if (error instanceof Error && error.message === 'track_checkout_unavailable') throw error;
              throw new Error('track_read_failed');
            });
        if (track && track.id !== submission.data.track) {
          const owners = deps.db
            .select()
            .from(schema.reviewPhaseOwners)
            .where(and(eq(schema.reviewPhaseOwners.gameId, game.id), eq(schema.reviewPhaseOwners.track, track.id)))
            .all();
          if (owners.some((owner) => owner.ticket !== submission.data.ticket)) throw new Error('track_owner_mismatch');
          submission.data.track = track.id;
        }
        if (
          track &&
          (track.category !== submission.data.category ||
            !track.phases.some((phase) => phase.id === submission.data.phase) ||
            phaseOwner(deps.db, game.id, track, submission.data.phase) !== submission.data.ticket)
        )
          throw new Error('track_owner_mismatch');
        const seen = new Set<number>();
        let totalBytes = 0;
        const staged: { bytes: Buffer; mime: string; hash: `sha256:${string}` }[] = [];
        for (const attachment of attachments) {
          if (!attachment || typeof attachment !== 'object' || !('index' in attachment) || !('mime' in attachment))
            throw new Error('invalid_request');
          const { index, mime } = attachment;
          if (!Number.isInteger(index) || typeof index !== 'number' || index < 0 || seen.has(index))
            throw new Error('invalid_request');
          seen.add(index);
          const item = submission.data.media[index];
          if (
            !item ||
            (item.kind !== 'still' && item.kind !== 'clip' && item.kind !== 'audio') ||
            !(item.kind === 'clip'
              ? mime === 'video/mp4'
              : item.kind === 'audio'
                ? ['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/mp4'].includes(mime)
                : mime === 'image/png' || mime === 'image/jpeg')
          )
            throw new Error('invalid_request');
          const file = await openWithin(join(dir, `${filename.slice(0, -5)}.${index}.media`), dir, constants.O_RDONLY);
          try {
            const size = (await file.stat()).size;
            totalBytes += size;
            if (size <= 0 || totalBytes > Math.min(deps.config.blobPutMaxBytes, 64 * 1024 * 1024))
              throw new Error('review_media_size_invalid');
            const bytes = Buffer.alloc(size + 1);
            const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
            if (
              bytesRead !== size ||
              `sha256:${createHash('sha256').update(bytes.subarray(0, size)).digest('hex')}` !== item.ref
            )
              throw new Error('invalid_request');
            staged.push({ bytes: bytes.subarray(0, size), mime, hash: item.ref as `sha256:${string}` });
          } finally {
            await file.close();
          }
        }
        let round;
        if (staged.length === 0) {
          round = published
            ? await withArtifactMutation(() =>
                submitPublishedRelay(deps, game.id, `${game.githubOwner}/${game.githubRepo}`, submission.data),
              )
            : await submitRelayedReview(
                deps,
                data.slug,
                `${game.githubOwner}/${game.githubRepo}`,
                submission.data,
                undefined,
                undefined,
                authorizedLive,
                track,
              );
        } else {
          if (
            !published &&
            submission.data.category === 'gameplay' &&
            submission.data.phase !== 'mock' &&
            !authorizedLive
          )
            throw new Error('invalid_request');
          round = await withArtifactMutation(async () => {
            const overlay = {
              ...deps.blobStore,
              put: deps.blobStore.put.bind(deps.blobStore),
              delete: deps.blobStore.delete.bind(deps.blobStore),
              signedGet: deps.blobStore.signedGet.bind(deps.blobStore),
              head: async (hash: `sha256:${string}`) => {
                const existing = await deps.blobStore.head(hash);
                if (existing) return existing;
                const item = staged.find((candidate) => candidate.hash === hash);
                return item ? { hash, bytes: item.bytes.length, mime: item.mime } : null;
              },
              open: async (hash: `sha256:${string}`) => {
                const item = staged.find((candidate) => candidate.hash === hash);
                const metadata = await deps.blobStore.head(hash);
                if (metadata && item && metadata.mime !== item.mime) return null;
                const existing = await deps.blobStore.open(hash);
                if (existing) return existing;
                return item
                  ? { ref: { hash, bytes: item.bytes.length, mime: item.mime }, stream: Readable.from(item.bytes) }
                  : null;
              },
            };
            class Rollback extends Error {
              constructor(readonly result: { id: string; round: number }) {
                super('rollback');
              }
            }
            if (published) {
              await submitPublishedRelay(
                { ...deps, blobStore: overlay },
                game.id,
                `${game.githubOwner}/${game.githubRepo}`,
                submission.data,
                true,
              );
              for (const attachment of staged) await deps.blobStore.put(attachment.bytes, attachment.mime);
              return submitPublishedRelay(deps, game.id, `${game.githubOwner}/${game.githubRepo}`, submission.data);
            }
            await submitRelayedReview(
              { ...deps, blobStore: overlay },
              data.slug,
              `${game.githubOwner}/${game.githubRepo}`,
              submission.data,
              new Set(staged.filter((item) => item.mime.startsWith('audio/')).map((item) => item.hash)),
              async (_deps, gameId, value, effort, audioVerified) => {
                await assertReviewMayPost(deps, gameId, value);
                try {
                  deps.db.transaction((tx) => {
                    throw new Rollback(submitRound(tx, gameId, value, effort, audioVerified));
                  });
                } catch (error) {
                  if (error instanceof Rollback) return error.result;
                  throw error;
                }
                throw new Error('review_preflight_failed');
              },
              authorizedLive,
              track,
            );
            for (const attachment of staged) await deps.blobStore.put(attachment.bytes, attachment.mime);
            return submitRelayedReview(
              deps,
              data.slug,
              `${game.githubOwner}/${game.githubRepo}`,
              submission.data,
              new Set(staged.filter((item) => item.mime.startsWith('audio/')).map((item) => item.hash)),
              async (_deps, gameId, value, effort, audioVerified) => {
                await assertReviewMayPost(deps, gameId, value);
                return submitRound(deps.db, gameId, value, effort, audioVerified);
              },
              authorizedLive,
              track,
            );
          });
        }
        result = { state: 'done', id: round.id, round: round.round };
        await response.writeFile(Buffer.from(JSON.stringify(result)));
        return;
      }
      if (data.kind !== undefined) throw new Error('invalid_request');
      const archive = await openWithin(join(dir, filename.replace(/\.json$/u, '.tgz')), dir, constants.O_RDONLY);
      let bytes: Buffer;
      try {
        const stat = await archive.stat();
        if (stat.size > ARCHIVE_LIMITS.compressedBytes) throw new Error('archive_too_large');
        bytes = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
          const read = await archive.read(bytes, offset, bytes.length - offset, offset);
          if (!read.bytesRead) throw new Error('archive_truncated');
          offset += read.bytesRead;
        }
      } finally {
        await archive.close();
      }
      const preview = await createPreview(deps, game.id, data.ticket, data.sha, bytes, data.branch);
      result = { state: 'done', gameId: preview.gameId, buildId: preview.buildId };
    } catch (error) {
      const code =
        error instanceof HttpError &&
        [
          'planner_ticket_limit',
          'planner_child_conflict',
          'planner_decision_conflict',
          'invalid_planner_child',
          'invalid_planner_base',
        ].includes(error.code)
          ? error.code
          : error instanceof Error && ['review_ticket_held', 'review_hold_unavailable'].includes(error.message)
            ? error.message
            : error instanceof AdmissionRefused
              ? error.body.error
              : data.kind === 'review' && error instanceof Error && reviewErrors.has(error.message)
                ? error.message
                : error instanceof Error &&
                    'code' in error &&
                    typeof error.code === 'string' &&
                    /^[A-Z][A-Z0-9_]{1,31}$/u.test(error.code)
                  ? error.code
                  : data.kind === 'review'
                    ? 'review_internal_error'
                    : 'preview upload refused';
      deps.log({
        event: 'preview_relay_failed',
        reason: code,
        ticket: typeof data.ticket === 'string' && ticketPattern.test(data.ticket) ? data.ticket : 'invalid',
        game: typeof data.slug === 'string' && /^[a-z0-9-]{1,100}$/u.test(data.slug) ? data.slug : 'invalid',
      });
      result = { state: 'failed', error: code };
      if (code === 'game_mismatch' && mismatchGame) {
        result.tokenGame = mismatchGame;
        result.requestedGame = data.slug;
      }
    }
    const output = Buffer.from(JSON.stringify(result));
    await response.writeFile(output);
  } catch {
    // A workspace can disappear or change while it is being scanned.
  } finally {
    await response?.close();
    await request?.close();
    await directory?.close();
  }
}

async function refreshCredential(
  workspace: string,
  secret: string,
  repo: string,
  ticket: string,
  game: string,
  grant: string,
  verifyTicket: PreviewTicketVerifier,
  requireGameLabel: boolean,
): Promise<void> {
  const context = join(workspace, '.gm', 'context');
  if ((await realpath(context).catch(() => '')) !== context) return;
  let directory;
  try {
    directory = await open(context, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    if ((await readlink(`/proc/self/fd/${directory.fd}`)) !== context) return;
    const current = await openWithin(join(context, 'preview.json'), context, constants.O_RDONLY)
      .then(async (handle) => {
        try {
          if ((await handle.stat()).size > 8192) return null;
          const buffer = Buffer.alloc(8193);
          const read = await handle.read(buffer, 0, buffer.length, 0);
          if (read.bytesRead > 8192) return null;
          return JSON.parse(buffer.subarray(0, read.bytesRead).toString('utf8')) as { token?: string };
        } finally {
          await handle.close();
        }
      })
      .catch(() => null);
    const claims = typeof current?.token === 'string' ? verifyPreviewToken(current.token, secret) : null;
    if (
      claims &&
      claims.ticket === ticket &&
      claims.game === game &&
      claims.grant === grant &&
      claims.expires > Date.now() + 30 * 60 * 1000
    )
      return;
    if ((refreshAttempts.get(workspace) ?? 0) > Date.now() - 60_000) return;
    if (refreshAttempts.size >= 5000) refreshAttempts.clear();
    refreshAttempts.set(workspace, Date.now());
    if (!(await verifyTicket(repo, ticket, game, requireGameLabel))) return;
    const path = `/proc/self/fd/${directory.fd}`;
    const temporary = `${path}/.preview-${randomUUID()}.tmp`;
    const handle = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(JSON.stringify({ token: mintPreviewToken(secret, ticket, grant, game) }));
    } finally {
      await handle.close();
    }
    try {
      await rename(temporary, `${path}/preview.json`);
    } finally {
      await rm(temporary, { force: true });
    }
  } catch {
    /* Workspaces may disappear while they are being refreshed. */
  } finally {
    await directory?.close();
  }
}

type ScanCounts = { directoriesVisited: number; worktreesFound: number; repositoryGrants: number };

async function scanWorkspace(
  deps: AppDeps,
  home: string,
  root: string,
  verifyTicket: PreviewTicketVerifier,
  daemon: { slug: string; repo: string },
): Promise<void> {
  const hash = createHash('sha256').update(root).digest('hex');
  const secretRoot = join(home, '.config/ogm/daemons', daemon.slug);
  const grant = await readFile(join(secretRoot, 'preview-grants', `${hash}.json`), 'utf8')
    .then(
      (text) => JSON.parse(text) as { ticket: string; game: string; grant: string },
      () => null,
    )
    .catch(() => null);
  const secret = await readFile(join(secretRoot, 'hook-secret'), 'utf8').catch(() => '');
  if (grant && secret.trim())
    await refreshCredential(
      root,
      secret.trim(),
      daemon.repo,
      grant.ticket,
      grant.game,
      grant.grant,
      verifyTicket,
      false,
    );

  const directory = join(root, '.gm', 'preview');
  const actual = await realpath(directory).catch(() => '');
  if (actual !== directory) return;
  const files = await readdir(directory).catch(() => []);
  for (const file of files) if (requestName.test(file)) await processRequest(deps, home, directory, file, verifyTicket);
}

async function scanDirectory(
  deps: AppDeps,
  home: string,
  root: string,
  depth: number,
  verifyTicket: PreviewTicketVerifier,
  daemon: { slug: string; repo: string },
  counts: ScanCounts,
): Promise<void> {
  if (depth > 6) return;
  counts.directoriesVisited += 1;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const worktree = entries.some((entry) => entry.name === '.git' && (entry.isFile() || entry.isDirectory()));
  // Managed hooks write at the checkout root. A worktree’s game, build, and asset trees are not sibling workspaces.
  if (worktree) counts.worktreesFound += 1;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue;
    if (entry.name === '.gm') await scanWorkspace(deps, home, root, verifyTicket, daemon);
    else if (!worktree)
      await scanDirectory(deps, home, join(root, entry.name), depth + 1, verifyTicket, daemon, counts);
  }
}

async function scanRepositoryGrants(
  deps: AppDeps,
  home: string,
  verifyTicket: PreviewTicketVerifier,
  counts: ScanCounts,
): Promise<void> {
  const games = await deps.db
    .select({ owner: schema.games.githubOwner, repo: schema.games.githubRepo })
    .from(schema.games);
  const repositories = new Set(
    games.filter((game) => game.owner && game.repo).map((game) => `${game.owner}/${game.repo}`.toLowerCase()),
  );
  for (const repo of repositories) {
    const hash = createHash('sha256').update(repo).digest('hex');
    const root = join(home, '.config/ogm/preview-repos', hash);
    const secret = await readFile(join(root, 'secret'), 'utf8').catch(() => '');
    if (!secret.trim()) continue;
    const files = await readdir(join(root, 'grants')).catch(() => []);
    for (const file of files) {
      if (!/^[0-9a-f]{64}\.json$/u.test(file)) continue;
      const data = await readFile(join(root, 'grants', file), 'utf8')
        .then(
          (text) => JSON.parse(text) as Partial<RepoGrant>,
          () => null,
        )
        .catch(() => null);
      if (
        !data ||
        data.repo !== repo ||
        typeof data.workspace !== 'string' ||
        typeof data.ticket !== 'string' ||
        typeof data.grant !== 'string' ||
        typeof data.game !== 'string' ||
        createHash('sha256').update(data.workspace).digest('hex') + '.json' !== file
      )
        continue;
      counts.repositoryGrants += 1;
      await refreshCredential(
        data.workspace,
        secret.trim(),
        repo,
        data.ticket,
        data.game,
        data.grant,
        verifyTicket,
        true,
      );
      const dir = join(data.workspace, '.gm', 'preview');
      if ((await realpath(dir).catch(() => '')) !== dir) continue;
      const entries = await readdir(dir).catch(() => []);
      const grant: RepoGrant = {
        repo,
        workspace: data.workspace,
        ticket: data.ticket,
        game: data.game,
        grant: data.grant,
        secret: secret.trim(),
      };
      for (const entry of entries)
        if (requestName.test(entry)) await processRequest(deps, home, dir, entry, verifyTicket, grant);
    }
  }
}

export async function scanPreviewRelay(
  deps: AppDeps,
  home = homedir(),
  verifyTicket: PreviewTicketVerifier = async () => false,
): Promise<ScanCounts> {
  const counts: ScanCounts = { directoriesVisited: 0, worktreesFound: 0, repositoryGrants: 0 };
  await scanRepositoryGrants(deps, home, verifyTicket, counts);
  const rows = await deps.db
    .select({ slug: schema.gameDaemons.slug, repo: schema.gameDaemons.repo })
    .from(schema.gameDaemons);
  for (const { slug, repo } of rows) {
    if (!/^[A-Za-z0-9_-]+$/u.test(slug)) continue;
    const root = join(home, '.local/share/ogm/daemons', slug, 'workspaces');
    await scanDirectory(deps, home, root, 0, verifyTicket, { slug, repo }, counts);
  }
  return counts;
}

export function startPreviewRelay(deps: AppDeps, verifyTicket: PreviewTicketVerifier): void {
  let running = false;
  let lastScanLog = Number.NEGATIVE_INFINITY;
  let maxScanMs = 0;
  let completedScans = 0;
  let skippedScans = 0;
  const scan = async () => {
    if (running) {
      skippedScans += 1;
      return;
    }
    running = true;
    const started = performance.now();
    try {
      const counts = await scanPreviewRelay(deps, homedir(), verifyTicket);
      const finished = performance.now();
      const scanMs = Math.round(finished - started);
      maxScanMs = Math.max(maxScanMs, scanMs);
      completedScans += 1;
      if (finished - lastScanLog >= SCAN_LOG_INTERVAL_MS) {
        lastScanLog = finished;
        deps.log({ event: 'preview_relay_scan', scanMs, maxScanMs, completedScans, skippedScans, ...counts });
        maxScanMs = 0;
        completedScans = 0;
        skippedScans = 0;
      }
    } catch (error) {
      deps.log({ event: 'preview_relay_scan_failed', reason: error instanceof Error ? error.message : 'Error' });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void scan(), SCAN_INTERVAL_MS);
  timer.unref();
  void scan();
}
