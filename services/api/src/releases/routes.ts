import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';

import { ChangeNoteSchema, type ChangeNote } from '@ogm/contracts';
import { deriveVersion } from '@ogm/design-log';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { endHold, holdOf } from './build-hold.js';
import { updatePublishResult } from './refused-release.js';
import { FsBaseDocSource } from '../design/base-doc.js';
import { findVisibleGame, getGameAccess, hasGameGrant, ownerFor } from '../games/games.js';
import { authorizedGameById, isCurrentGameEditor } from '../games/authorize.js';
import { playersVersion } from '../promotions/players.js';
import { countSavesAboveSchema } from '../saves/store.js';
import { publishWhenChecked } from './checked-save.js';
import { releaseScenes } from './release-scenes.js';
import { CommitUnavailable, HttpCommitClient } from './commit-client.js';
import { checkPublishRights, RightsCheckUnavailable } from './rights.js';
import { buildRetention, collectBuildArtifact } from './gc.js';
import { currentPublishedBuild, servesBuild } from '../artifacts/published.js';
import { issueGrant } from '../artifacts/grants.js';
import {
  ReleaseError,
  addChangeNote,
  getBuild,
  listBuilds,
  listReleases,
  publish,
  published,
  registerBuild,
  rollback,
  updateBuild,
  type ReleaseRuntime,
} from './service.js';
import { missingOffer } from './merged-offers.js';
import { publishPreview, requireMainBuild, rollbackPreview } from './preview.js';
import { musicAdded } from './music-added.js';
import { proofOf } from '../input-checks/gate.js';
import { isInstanceOwner } from '../input-checks/owner.js';
import { askInputCheck } from '../input-checks/run.js';
import { openUpload } from '../uploads/open.js';
import { listCheckRecords } from '../builds/check-records.js';

export const prefix = '/';
export type { ReleaseRuntime } from './service.js';

const runtimes = new WeakMap<AppDeps, ReleaseRuntime>();

export function setReleaseRuntime(deps: AppDeps, runtime: ReleaseRuntime): void {
  runtimes.set(deps, runtime);
}

export function defaultReleaseRuntime(deps: AppDeps): ReleaseRuntime {
  return {
    source: new FsBaseDocSource(deps.config.gamesRoot),
    commit: new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken),
    checkRights: checkPublishRights,
    countSavesAboveSchema: async (gameId, schema) => countSavesAboveSchema(deps.sqlite, gameId, schema),
    deriveVersion,
    onBuildTested: async () => undefined,
    gamesOrigin: deps.config.gamesOrigin,
    now: () => new Date(),
  };
}

export function setup(deps: AppDeps): void {
  if (runtimes.has(deps)) return;
  runtimes.set(deps, defaultReleaseRuntime(deps));
}

export function releaseRuntimeFor(deps: AppDeps): ReleaseRuntime {
  const found = runtimes.get(deps);
  if (!found) throw new Error('release runtime was not configured');
  return found;
}

function runtime(c: { get(name: 'deps'): AppDeps }): ReleaseRuntime {
  return releaseRuntimeFor(c.get('deps'));
}

function requireBuilder(c: Parameters<typeof requirePrincipal>[0]): void {
  const principal = requirePrincipal(c, ['service']);
  if (principal.service !== 'builder') throw new HttpError(403, 'forbidden');
}

function requirePlayer(c: Parameters<typeof requirePrincipal>[0], gameId: string) {
  const principal = requirePrincipal(c, ['user']);
  const game = findVisibleGame(c.get('deps').db, gameId, actorFromPrincipal(principal));
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: ownerFor(c.get('deps').db, game, principal.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(c.get('deps').db, game.id, principal.userId),
      gameAccess: getGameAccess(c.get('deps').db, game.id, principal.userId),
    }),
  );
  return { principal, game };
}

/** The game's owner or an administrator: an Edit grant is not enough. */
function requirePublisher(c: Parameters<typeof requirePrincipal>[0], gameId: string) {
  authorizedGameById(c, 'game.publish', gameId);
  return requirePrincipal(c, ['user']);
}

function errorResponse(c: Parameters<Parameters<Hono<ApiBindings>['onError']>[0]>[1], error: unknown): Response {
  if (error instanceof CommitUnavailable) return c.json({ error: 'commit_unavailable' }, 502);
  if (error instanceof RightsCheckUnavailable) return c.json({ error: 'rights_check_unavailable' }, 502);
  if (!(error instanceof ReleaseError)) throw error;
  if (error.payload && 'verdict' in error.payload) return c.json(error.payload, 403);
  if (error.payload && 'rights' in error.payload) return c.json(error.payload, 422);
  if (error.payload && 'inputs' in error.payload)
    return c.json({ error: error.code, ...error.payload.inputs }, error.status);
  return c.json({ error: error.code }, error.status);
}

/** A refusal by the input check says what failed, and to the owner that they may decide otherwise. */
function withFaults(c: Parameters<typeof isInstanceOwner>[0], buildId: string, error: unknown): unknown {
  if (!(error instanceof ReleaseError) || !error.code.startsWith('input_check_')) return error;
  const results = proofOf(c.get('deps'), 'check', buildId)?.results ?? [];
  const faults = results.filter(({ verdict }) => verdict !== 'pass').map(({ id, reason }) => `${id}: ${reason}`);
  return new ReleaseError(error.code, 409, { inputs: { faults, mayOverride: isInstanceOwner(c) } });
}

/** A publish that waits for its release check, which then makes the version. */
const CHECKING = { state: 'checking' } as const;

async function releaseAction<T>(
  c: Parameters<Parameters<Hono<ApiBindings>['onError']>[0]>[1],
  action: () => Promise<T>,
  status: 200 | 201 = 201,
): Promise<Response> {
  try {
    const result = await action();
    return c.json(result, result === CHECKING ? 202 : status);
  } catch (error) {
    return errorResponse(c, error);
  }
}

const note = z.object({
  jobId: z.string().optional(),
  txId: z.string().optional(),
  kind: z.enum(['fix', 'add', 'change', 'remove']),
  source: ChangeNoteSchema.shape.source,
  revision: ChangeNoteSchema.shape.revision,
  impact: z.enum(['major', 'minor', 'patch']).optional(),
  url: ChangeNoteSchema.shape.url,
  text: z.string().trim().min(1).max(500),
});
const buildBody = z
  .object({
    branchId: z.string().min(1),
    gitSha: z.string().regex(/^[0-9a-f]{40}$/),
    jobId: z.string().optional(),
    sdkVersion: z.string().min(1),
    saveSchemaVersion: z.number().int().nonnegative(),
    migratesFromSchema: z.number().int().nonnegative().optional(),
    achievementCatalogHash: z.string().regex(/^[0-9a-f]{64}$/),
    artifactPath: z.string().min(1),
    changeNotes: z.array(note).optional(),
  })
  .strict();
const buildPatch = z.union([
  z.object({ status: z.enum(['building', 'tested', 'failed']) }).strict(),
  z.object({ artifact: z.literal('gc') }).strict(),
]);
const retentionBody = z.object({ budgetBytes: z.number().int().positive(), apply: z.boolean().optional() }).strict();
const changelog = z
  .object({ summary: z.string().trim().min(1), items: z.array(note).optional() })
  .transform((value) => ({
    summary: value.summary,
    items: value.items ?? [],
  }));
const publishBody = z
  .object({
    buildId: z.string().min(1),
    /** The design revision whose changes were shown: any other one is refused. */
    rev: z.number().int().nonnegative().optional(),
    /** The version these changes were listed against, null before the first: refused when another one is live. */
    liveReleaseId: z.string().min(1).nullable().optional(),
    changelog: changelog.optional(),
  })
  .strict();
const rollbackBody = z.object({ releaseId: z.string().min(1) }).strict();
const publishPreviewQuery = z.object({ buildId: z.string().min(1) }).strict();
const rollbackPreviewQuery = z.object({ releaseId: z.string().min(1) }).strict();
const changeNoteBody = z
  .object({
    jobId: z.string().optional(),
    kind: note.shape.kind,
    source: note.shape.source,
    impact: note.shape.impact,
    url: note.shape.url,
    text: note.shape.text,
  })
  .strict();

const routes = new Hono<ApiBindings>()
  .post('/internal/games/:gameId/builds', async (c) => {
    requireBuilder(c);
    const body = await parseBody(c, buildBody);
    try {
      return c.json(registerBuild(c.get('deps'), runtime(c), c.req.param('gameId'), body), 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .patch('/internal/builds/:buildId', async (c) => {
    requireBuilder(c);
    const body = await parseBody(c, buildPatch);
    try {
      return c.json(
        'status' in body
          ? await updateBuild(c.get('deps'), runtime(c), c.req.param('buildId'), body.status)
          : await collectBuildArtifact(c.get('deps'), c.req.param('buildId')),
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  /* Build retention (#2331): a dry run unless `apply`; referenced builds are never collected. */
  .post('/internal/builds/retention', async (c) => {
    requireBuilder(c);
    return c.json(await buildRetention(c.get('deps'), await parseBody(c, retentionBody)));
  })
  .get('/api/v1/games/:gameId/builds', (c) => {
    authorizedGameById(c, 'game.edit', c.req.param('gameId'));
    return c.json({ builds: listBuilds(c.get('deps'), c.req.param('gameId')) });
  })
  /* Which commit a build came from, for anyone who can play it: `gm design parity` checks a capture's build this way. */
  .get('/api/v1/games/:gameId/builds/:buildId/provenance', (c) => {
    const { principal, game } = requirePlayer(c, c.req.param('gameId'));
    const buildId = c.req.param('buildId');
    const inspector = principal.platformRole !== 'none' || isCurrentGameEditor(c.get('deps'), game, principal);
    const build = getBuild(c.get('deps'), game.id, buildId);
    if (!build || (!inspector && !servesBuild(c.get('deps'), game.id, buildId)))
      throw new HttpError(404, 'build_not_found');
    return c.json({ id: build.id, gitSha: build.gitSha, status: build.status });
  })
  .get('/api/v1/games/:gameId/publish-checks', (c) => {
    authorizedGameById(c, 'game.edit', c.req.param('gameId'));
    return c.json({ records: listCheckRecords(c.get('deps'), c.req.param('gameId')) });
  })
  .get('/api/v1/games/:gameId/publish-preview', async (c) => {
    requirePublisher(c, c.req.param('gameId'));
    const query = parseQuery(c, publishPreviewQuery);
    return releaseAction(
      c,
      async () => {
        const input = { gameId: c.req.param('gameId'), buildId: query.buildId };
        const preview = await publishPreview(c.get('deps'), runtime(c), input);
        const music = await musicAdded(c.get('deps'), runtime(c), input);
        const { build } = requireMainBuild(c.get('deps'), input.gameId, input.buildId);
        /* When nobody can say now, publishing asks once more. */
        const missing = await missingOffer(c.get('deps'), build).catch(() => undefined);
        return { ...preview, ...(music ? { music } : {}), ...(missing ? { missing } : {}) };
      },
      200,
    );
  })
  .post('/api/v1/games/:gameId/publish', async (c) => {
    const principal = requirePublisher(c, c.req.param('gameId'));
    const { buildId, liveReleaseId, changelog, ...body } = await parseBody(c, publishBody);
    const deps = c.get('deps');
    const gameId = c.req.param('gameId');
    return releaseAction(c, async () => {
      const shown = { rev: body.rev, liveReleaseId };
      const rev = (await openUpload(deps, runtime(c), gameId, buildId, shown)) ?? body.rev;
      try {
        const input = { gameId, buildId, actor: principal.userId, changelog, rev, expectedReleaseId: liveReleaseId };
        /* Whoever presses Publish decides about a held build (#4868); its waiting version is this one. */
        const released = await publish(deps, runtime(c), { ...input, evenHeld: true });
        if (holdOf(deps, buildId)) updatePublishResult(deps, buildId, 'published');
        endHold(deps, { id: buildId, gameId }, principal.userId);
        return released;
      } catch (error) {
        const checkFirst =
          error instanceof ReleaseError && ['release_check_required', 'input_check_required'].includes(error.code);
        if (checkFirst && error.code === 'input_check_required') askInputCheck(deps, buildId);
        if (rev === undefined || !checkFirst) throw withFaults(c, buildId, error);
        const scenes = await releaseScenes(deps, runtime(c).source, { id: buildId, gameId });
        const save = { gameId, buildId, rev, liveReleaseId, changelog, actor: principal.userId, scenes };
        if (!publishWhenChecked(deps, save)) throw error;
        endHold(deps, { id: buildId, gameId }, principal.userId);
        return CHECKING;
      }
    });
  })
  .get('/api/v1/games/:gameId/rollback-preview', async (c) => {
    requirePublisher(c, c.req.param('gameId'));
    const query = parseQuery(c, rollbackPreviewQuery);
    return releaseAction(
      c,
      () => rollbackPreview(c.get('deps'), runtime(c), { gameId: c.req.param('gameId'), releaseId: query.releaseId }),
      200,
    );
  })
  .post('/api/v1/games/:gameId/rollback', async (c) => {
    const principal = requirePublisher(c, c.req.param('gameId'));
    const body = await parseBody(c, rollbackBody);
    return releaseAction(c, () =>
      rollback(c.get('deps'), runtime(c), {
        gameId: c.req.param('gameId'),
        releaseId: body.releaseId,
        actor: principal.userId,
      }),
    );
  })
  .get('/api/v1/games/:gameId/releases', (c) => {
    authorizedGameById(c, 'game.edit', c.req.param('gameId'));
    const [deps, gameId] = [c.get('deps'), c.req.param('gameId')];
    const players = playersVersion(deps, gameId);
    return c.json({ releases: listReleases(deps, gameId), ...(players ? { players } : {}) });
  })
  .get('/api/v1/games/:gameId/published', async (c) => {
    const deps = c.get('deps');
    const { principal, game } = requirePlayer(c, c.req.param('gameId'));
    try {
      const release = published(deps, c.req.param('gameId'));
      const legacy = deps.config.allowLegacyFrameAssets === true;
      const listedRelease = game.visibility === 'listed' && game.releaseState === 'released';
      const scoped = legacy || deps.config.requireGameGrants || !listedRelease;
      if (scoped && currentPublishedBuild(deps, game.id) !== release.buildId)
        throw new HttpError(404, 'published_build_unavailable');
      const playUrl = new URL(`/g/${encodeURIComponent(release.gameId)}`, deps.config.appOrigin);
      playUrl.search = new URLSearchParams({ build: release.buildId, mode: 'play', slice: '1' }).toString();
      let buildUrl = playUrl.href;
      if (scoped) {
        c.header('Cache-Control', 'private, no-store');
        if (legacy) {
          const grant = await issueGrant(deps, game.id, release.buildId, principal.userId, c.req.raw.headers, 'player');
          buildUrl = new URL(
            `/d/${encodeURIComponent(release.gameId)}/${encodeURIComponent(release.buildId)}/${grant}/`,
            deps.config.gamesOrigin,
          ).href;
        }
      } else {
        const digest = createHash('sha256').update(JSON.stringify(release.changelog)).digest('hex').slice(0, 16);
        const etag = `"${release.id}-${digest}"`;
        c.header('ETag', etag);
        c.header('Cache-Control', 'no-cache');
        if (c.req.header('if-none-match') === etag) return c.body(null, 304);
      }
      return c.json({
        releaseId: release.id,
        version: release.version,
        buildId: release.buildId,
        buildUrl,
        changelog: release.changelog,
      });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/api/v1/games/:gameId/change-notes', async (c) => {
    const principal = requirePrincipal(c, ['job']);
    const gameId = c.req.param('gameId');
    if (principal.gameId !== gameId) throw new HttpError(403, 'forbidden');
    const body = await parseBody(c, changeNoteBody);
    if (body.jobId !== undefined && body.jobId !== principal.jobId) throw new HttpError(403, 'forbidden');
    return c.json(
      addChangeNote(c.get('deps'), runtime(c), {
        gameId,
        jobId: principal.jobId,
        kind: body.kind as ChangeNote['kind'],
        ...(body.source ? { source: body.source } : {}),
        ...(body.impact ? { impact: body.impact } : {}),
        ...(body.url ? { url: body.url } : {}),
        text: body.text,
      }),
      201,
    );
  });

export default routes;
