import { Hono, type Context } from 'hono';
import { Readable } from 'node:stream';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import {
  CreateReport,
  CompleteTriage,
  Id,
  IsoTime,
  REPORT_CAPTURE_MAX_CHARS,
  REPORT_STILL_OFFSETS_MS,
  type CreateReportResponse,
  type IssueWriter,
  type ReportError,
  type ReportRoute,
} from '@ogm/contracts';
import { schema } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { serveAuthorizedBlob, type BlobHash } from '@ogm/blob-store';
import { and, countDistinct, eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { findGame, findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { latestRoundForTicket } from '../review-rounds/store.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { readBoundedBody } from '../app/read-body.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { StoredIssueWriter } from './issue-writer.js';
import { recoverReportCaptures } from './capture-delivery.js';
import { PLATFORM_ISSUE_LABELS, REPORTS_PER_USER_PER_HOUR } from './policy.js';
import { admitRepair } from './repair.js';
import { frameKey, normaliseMessage } from './signature.js';
import {
  claimPlatformFiling,
  claimTriage,
  findOpenTriage,
  findReport,
  jobState,
  listPlatformQueue,
  listReports,
  recordReport,
  reportCaptures,
  releasePlatformFiling,
  setBundleKey,
  setPlatformRef,
  setReportJob,
  setReportRoute,
  type Intake,
} from './store.js';
import { completeTriage, DIAGNOSTICS_MAX_BYTES, storeDiagnostics } from './triage.js';
import { activeEnergyProbe, isEnergyProbe } from '../qa/energy-probe.js';
import { cleanupEnergyProbeReport } from '../qa/energy-report.js';
import { allowJobCreate } from '../jobs/rate-limit.js';
import { playableReportGame } from './viewer.js';

// Every still at its largest, plus room for the words, the error and the envelope.
const REPORT_MAX_BYTES = REPORT_STILL_OFFSETS_MS.length * REPORT_CAPTURE_MAX_CHARS + 1024 * 1024;
const BUNDLE_TYPES = new Set(['application/octet-stream', 'application/json', 'application/gzip']);

type ReportsContext = { perUser: ReturnType<typeof createRateLimiter>; issueWriter: IssueWriter };
const contexts = new WeakMap<AppDeps, ReportsContext>();

export function setup(deps: AppDeps): void {
  contexts.set(deps, {
    perUser: createRateLimiter(REPORTS_PER_USER_PER_HOUR),
    issueWriter: new StoredIssueWriter(deps.db),
  });
  recoverReportCaptures(deps);
}

function context(deps: AppDeps): ReportsContext {
  const found = contexts.get(deps);
  if (!found) throw new Error('reports routes used before setup');
  return found;
}

function requireViewer(actor: Actor, game: { ownerId: string }): void {
  if (game.ownerId === actor.userId) return;
  requireAuthorization(authorize(actor, 'report.view', {}));
}

function stillResponse(c: Context<ApiBindings>, image: string | null | undefined) {
  if (!image) throw new HttpError(404, 'screenshot_not_found');
  c.header('Cache-Control', 'private, no-store');
  c.header('Content-Type', 'image/webp');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(Buffer.from(image.split(',')[1]!, 'base64'));
}

// Only redacted, normalised error metadata; never the reporter's text or bundle.
function platformIssue(deps: AppDeps, intake: Intake, error: ReportError) {
  const games =
    deps.db
      .select({ n: countDistinct(schema.reports.gameId) })
      .from(schema.reports)
      .where(eq(schema.reports.platformSignature, intake.signature.signature))
      .get()?.n ?? 1;
  return {
    title: `Platform ${error.type}: ${intake.signature.signature.slice(0, 8)}`,
    body: [
      `Signature ${intake.signature.signature}`,
      `Type ${error.type}`,
      `Message ${normaliseMessage(error.message)}`,
      `Frames ${error.frames.slice(0, 3).map(frameKey).join(', ')}`,
      `Games affected ${games}`,
    ].join('\n'),
    labels: [...PLATFORM_ISSUE_LABELS],
  };
}

const LIVE_JOB_STATES = new Set(['queued', 'admitted', 'filed', 'running', 'paused_budget']);

// Attach to the signature's live repair; re-admit only when an earlier repair finished and the bug came back.
// A failed or cancelled repair is left for the owner: the report is stored and nothing is spent.
export async function routeRepair(
  deps: AppDeps,
  { report, signature: sig }: Pick<Intake, 'report' | 'signature'>,
  game: { id: string; ownerId: string },
  qaEnergyProbe = false,
): Promise<{
  route?: ReportRoute;
  jobId?: string;
  pendingBudget?: true;
  resetsAt?: string;
  budgetReason?: 'weekly_user';
}> {
  const previousJobId = sig.openJobId;
  const previousState = previousJobId ? jobState(deps.db, previousJobId) : undefined;
  if (previousJobId && previousState && LIVE_JOB_STATES.has(previousState)) {
    setReportJob(deps.db, report.id, sig.signature, previousJobId);
    return { jobId: previousJobId };
  }
  if (previousState !== undefined && previousState !== 'done') {
    setReportRoute(deps.db, report.id, 'stored');
    return { route: 'stored' };
  }

  if (!allowJobCreate(deps, game.ownerId)) throw new HttpError(429, 'rate_limited');

  let outcome;
  try {
    outcome = await admitRepair(
      {
        db: deps.db,
        sqlite: deps.sqlite,
        events: deps.events,
        qaEnergyProbe,
        defaults: {
          dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
          creatorJobLimit: deps.config.creatorJobLimit,
          defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
          resetZone: deps.config.resetZoneDefault,
        },
      },
      {
        gameId: game.id,
        ownerId: game.ownerId,
        reportId: report.id,
        releaseId: report.releaseId,
        signature: sig.signature,
        reproduction: report.reproduction,
        previousJobId,
      },
    );
  } catch (error) {
    deps.log({ event: 'report-repair-admission-failed', reportId: report.id, error: String(error) });
    throw new HttpError(502, 'repair_admission_failed', undefined, { reportId: report.id });
  }
  if (outcome.jobId) {
    setReportJob(deps.db, report.id, sig.signature, outcome.jobId);
    return { jobId: outcome.jobId };
  }
  setReportRoute(deps.db, report.id, 'stored');
  if (outcome.attemptsExhausted) {
    deps.log({ event: 'report-repair-attempts-exhausted', reportId: report.id, signature: sig.signature });
    return { route: 'stored' };
  }
  return {
    route: 'stored',
    pendingBudget: true,
    resetsAt: 'resetsAt' in outcome ? outcome.resetsAt : undefined,
    budgetReason: 'budgetReason' in outcome ? outcome.budgetReason : undefined,
  };
}

const listQuery = z.object({ gameId: Id }).strict();
const claimBody = z.strictObject({ now: IsoTime, staleBefore: IsoTime });
const dedupeQuery = z.strictObject({ signature: z.string().regex(/^[0-9a-f]{64}$/), exclude: Id });

function requireRepairService(c: Parameters<typeof requirePrincipal>[0]): void {
  const principal = requirePrincipal(c, ['service']);
  if (principal.service !== 'repair') throw new HttpError(403, 'forbidden');
}

const routes = new Hono<ApiBindings>()
  .post(
    '/',
    async (c, next) => {
      const principal = requirePrincipal(c, ['user']);
      const deps = c.get('deps');
      const actor = actorFromPrincipal(principal);
      if (!context(deps).perUser(actor.userId)) throw new HttpError(429, 'rate_limited');
      await next();
    },
    bodyLimit({ maxSize: REPORT_MAX_BYTES }),
    async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const deps = c.get('deps');
      const actor = actorFromPrincipal(principal);
      const body = await parseBody(c, CreateReport);
      const round =
        body.liveTicket && body.skipRepair === true && !body.error && isReviewAdmin(deps, principal)
          ? latestRoundForTicket(deps.db, body.gameId, body.liveTicket)
          : undefined;
      const liveReview = Boolean(
        round &&
        round.verdict === null &&
        (JSON.parse(round.media) as { kind: string; ref: string }[]).some(
          (item) => item.kind === 'build' && item.ref === `live-${round.id}`,
        ),
      );
      const game = liveReview ? findGame(deps.db, body.gameId) : findVisibleGame(deps.db, body.gameId, actor);
      if (liveReview && game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
      const resource = {
        gameId: game.id,
        ownerId: game.ownerId,
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: hasGameGrant(deps.db, game.id, actor.userId),
        gameAccess: getGameAccess(deps.db, game.id, actor.userId),
      };
      if (!liveReview) requireAuthorization(authorize(actor, 'game.play', resource));
      requireAuthorization(authorize(actor, 'report.file'));
      const canEdit = authorize(actor, 'game.edit', resource).ok;
      if (canEdit && actor.userId === game.ownerId && !body.skipRepair) {
        if (principal.capability !== 'creator' || principal.platformRole === 'qa')
          throw new HttpError(403, 'forbidden');
        if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
      }

      const probe = isEnergyProbe(c, principal.userId);
      const probeId = probe ? c.req.header('x-ogm-qa-energy-probe') : undefined;
      if (probe && activeEnergyProbe(deps.db)?.id !== probeId) throw new HttpError(409, 'qa_energy_probe_stale');
      if (
        probe &&
        (!probeId ||
          !z.uuid().safeParse(probeId).success ||
          game.ownerId !== principal.userId ||
          body.text !== `qa-energy-probe:${probeId}` ||
          body.error?.type !== 'QaEnergyProbe' ||
          body.error.frames.length !== 1 ||
          body.error.frames[0]?.file !== `/g/${game.id}/qa/probe-${probeId}.js`)
      ) {
        throw new HttpError(400, 'qa_energy_probe_invalid');
      }
      try {
        // A client-supplied bundleKey is ignored: bundles arrive through POST /:id/bundle only.
        const intake = recordReport(deps, {
          body: { ...body, bundleKey: undefined },
          reporterId: actor.userId,
          ...(canEdit ? {} : { approval: { reporterType: actor.capability } }),
          now: new Date(),
          ...(!probe &&
          canEdit &&
          actor.userId === game.ownerId &&
          actor.userId === deps.config.instanceOwnerId &&
          principal.capability === 'creator' &&
          principal.platformRole !== 'qa' &&
          c.get('agentAuthenticated')
            ? { qaOrigin: deps.config.publicApiOrigin ?? deps.config.appOrigin }
            : {}),
        });
        const { report, signature: sig } = intake;
        if (probe && report.route !== 'game_repair') throw new HttpError(409, 'qa_energy_probe_wrong_route');
        const response: CreateReportResponse = {
          reportId: report.id,
          signature: sig.signature,
          route: report.route,
          ...(report.capturesJson && body.captures && report.capturesJson === JSON.stringify(body.captures)
            ? { capturesStored: body.captures.length }
            : {}),
        };
        if (intake.duplicate) {
          if (report.jobId) response.jobId = report.jobId;
          return c.json(response, 201);
        }
        if (report.route === 'game_repair') {
          if (canEdit && actor.userId === game.ownerId && !body.skipRepair) {
            Object.assign(response, await routeRepair(deps, intake, game, probe));
          } else {
            setReportRoute(deps.db, report.id, 'stored');
            response.route = 'stored';
          }
        } else if (report.route === 'platform' && body.error && claimPlatformFiling(deps.db, sig.signature)) {
          try {
            const { ref } = await context(deps).issueWriter.file(platformIssue(deps, intake, body.error));
            setPlatformRef(deps.db, sig.signature, ref);
          } catch (error) {
            releasePlatformFiling(deps.db, sig.signature);
            deps.log({ event: 'report-platform-issue-failed', reportId: report.id, error: String(error) });
          }
        }
        return c.json(response, 201);
      } finally {
        if (probeId) cleanupEnergyProbeReport(deps.db, probeId);
      }
    },
  )
  .get('/', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const { gameId } = parseQuery(c, listQuery);
    const actor = actorFromPrincipal(principal);
    requireViewer(actor, findGame(deps.db, gameId));
    return c.json({ reports: listReports(deps.db, gameId, actor.platformRole === 'admin' ? undefined : actor.userId) });
  })
  .get('/platform-queue', (c) => {
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(authorize(actorFromPrincipal(principal), 'report.view'));
    return c.json({ issues: listPlatformQueue(c.get('deps').db) });
  })
  .post('/triage/claim', async (c) => {
    requireRepairService(c);
    const deps = c.get('deps');
    const body = await parseBody(c, claimBody);
    if (body.staleBefore > body.now) throw new HttpError(400, 'invalid_stale_before');
    const report = claimTriage(deps, body);
    if (!report) return c.json({ report: null });
    return c.json({
      reportId: report.id,
      gameId: report.gameId,
      ...(report.releaseId ? { releaseId: report.releaseId } : {}),
      buildHash: report.buildHash,
      route: report.route,
      ...(report.jobId ? { jobId: report.jobId } : {}),
      ...(report.text ? { text: report.text } : {}),
      ...(report.errorJson ? { error: JSON.parse(report.errorJson) as ReportError } : {}),
    });
  })
  .get('/triage/:id/bundle', async (c) => {
    requireRepairService(c);
    const report = findReport(c.get('deps').db, c.req.param('id'));
    if (report.triageState !== 'processing' || report.bundleKey === null) throw new HttpError(404, 'bundle_not_found');
    const result = await serveAuthorizedBlob(c.get('deps').blobStore, report.bundleKey as BlobHash);
    const body = result.stream ? (Readable.toWeb(result.stream as Readable) as ReadableStream) : null;
    return new Response(body, { status: result.status, headers: result.headers });
  })
  .get('/triage/dedupe', (c) => {
    requireRepairService(c);
    const query = parseQuery(c, dedupeQuery);
    const deps = c.get('deps');
    const source = findReport(deps.db, query.exclude);
    const report = findOpenTriage(deps.db, query.signature, source.gameId, source.id);
    return c.json({ jobId: report?.jobId ?? null });
  })
  .post('/triage/:id/diagnostics', async (c) => {
    requireRepairService(c);
    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > DIAGNOSTICS_MAX_BYTES) throw new HttpError(413, 'diagnostics_too_large');
    const bytes = await readBoundedBody(c.req.raw, DIAGNOSTICS_MAX_BYTES, 'bundle_too_large');
    const diagnosticsKey = await storeDiagnostics(c.get('deps'), c.req.param('id'), bytes);
    return c.json({ diagnosticsKey }, 201);
  })
  .post('/triage/:id/complete', async (c) => {
    requireRepairService(c);
    const completion = await parseBody(c, CompleteTriage);
    return c.json(completeTriage(c.get('deps'), c.req.param('id'), completion));
  })
  .post('/:id/bundle', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const report = findReport(deps.db, c.req.param('id'));
    if (report.reporterId !== principal.userId) throw new HttpError(403, 'not_reporter');
    if (report.bundleKey !== null) throw new HttpError(409, 'bundle_exists');
    const contentType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!BUNDLE_TYPES.has(contentType)) throw new HttpError(415, 'unsupported_bundle_type');
    const max = deps.config.reportBundleMaxBytes;
    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > max) throw new HttpError(413, 'bundle_too_large');
    const bytes = await readBoundedBody(c.req.raw, max, 'bundle_too_large');
    if (bytes.byteLength === 0) throw new HttpError(400, 'empty_bundle');

    try {
      const { hash } = await deps.blobStore.put(bytes, contentType);
      if (!setBundleKey(deps.db, report.id, hash)) throw new HttpError(409, 'bundle_exists');
      return c.json({ reportId: report.id, bundleKey: hash }, 201);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      deps.log({ event: 'report-bundle-store-failed', reportId: report.id, error: String(error) });
      return c.json({ reportId: report.id }, 201);
    }
  })
  .get('/:id', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const admin = authorize(actorFromPrincipal(principal), 'report.view');
    const own = deps.db
      .select()
      .from(schema.reports)
      .where(and(eq(schema.reports.id, c.req.param('id')), eq(schema.reports.reporterId, principal.userId)))
      .get();
    if (!own) requireAuthorization(admin);
    const report = own ?? findReport(deps.db, c.req.param('id'));
    if (!admin.ok) playableReportGame(deps, report.gameId, principal);
    c.header('Cache-Control', 'private, no-store');
    return c.json({
      reportId: report.id,
      gameId: report.gameId,
      buildHash: report.buildHash,
      ...(report.releaseId ? { releaseId: report.releaseId } : {}),
      ...(report.text ? { text: report.text } : {}),
      ...(report.errorJson ? { error: JSON.parse(report.errorJson) as ReportError } : {}),
      ...(report.screenshot ? { screenshot: report.screenshot } : {}),
      ...(report.capturesJson ? { captures: JSON.parse(report.capturesJson) } : {}),
      hasBundle: report.bundleKey !== null,
      createdAt: report.createdAt,
    });
  })
  .get('/:id/bundle', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const report = findReport(deps.db, c.req.param('id'));
    requireAuthorization(authorize(actorFromPrincipal(principal), 'report.view', {}));
    if (report.bundleKey === null) throw new HttpError(404, 'bundle_not_found');
    return c.redirect(`/blobs/sha256/${report.bundleKey.slice(7)}`, 302);
  })
  .get('/:id/screenshot', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const report = findReport(deps.db, c.req.param('id'));
    requireViewer(actorFromPrincipal(principal), findGame(deps.db, report.gameId));
    return stillResponse(c, report.screenshot);
  })
  .get('/:id/stills/:index', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const report = findReport(deps.db, c.req.param('id'));
    requireViewer(actorFromPrincipal(principal), findGame(deps.db, report.gameId));
    return stillResponse(c, reportCaptures(report)[Number(c.req.param('index'))]?.image);
  });

export default routes;
