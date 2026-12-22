import { Hono } from 'hono';
import { isDeepStrictEqual } from 'node:util';

import { CreatePlaySnapshotSchema, PlaySnapshotIdSchema, SNAPSHOTS_ROUTE } from '@ogm/contracts';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { readBoundedBody } from '../app/read-body.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import type { ApiBindings } from '../app/types.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
import { capturePlayableBuild } from './capture-build.js';
import { capturedSnapshotDesign, isPlayableSnapshotBuild } from './playable-build.js';
import { verifySnapshotPermit } from './permit.js';
import { SnapshotNotFound, createPlaySnapshot, getPlaySnapshot } from './store.js';

export const prefix = '/api/v1';

/** Bound the save and captured editor design separately. */
const MAX_SNAPSHOT_BYTES = 640 * 1024;
const MAX_DESIGN_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_SNAPSHOT_BYTES + MAX_DESIGN_BYTES;

type Context = Parameters<typeof requirePrincipal>[0];

/** Anyone who may play the game may keep or open a moment of it, as with saves. */
function playableGame(c: Context) {
  const principal = requirePrincipal(c, ['user']);
  const db = c.get('deps').db;
  const game = findVisibleGame(db, c.req.param('gameId') ?? '', actorFromPrincipal(principal));
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(db, game.id, principal.userId),
      gameAccess: getGameAccess(db, game.id, principal.userId),
    }),
  );
  return { userId: principal.userId, gameId: game.id, principal, game };
}

const snapshots = new Hono<ApiBindings>();

snapshots.post('/', async (c) => {
  const { userId, gameId, principal, game } = playableGame(c);
  if (Number(c.req.header('content-length') ?? '0') > MAX_REQUEST_BYTES) {
    throw new HttpError(413, 'snapshot_too_large');
  }
  const bytes = await readBoundedBody(c.req.raw, MAX_REQUEST_BYTES, 'snapshot_too_large');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
  const body = CreatePlaySnapshotSchema.safeParse(raw);
  if (!body.success) {
    throw new HttpError(
      400,
      'invalid_request',
      undefined,
      body.error.issues.map(({ code, path, message }) => ({ code, path, message })),
    );
  }
  const { editorDesign, playingDesign, snapshotPermit, ...saveEnvelope } = body.data;
  if (
    Buffer.byteLength(JSON.stringify(saveEnvelope)) > MAX_SNAPSHOT_BYTES ||
    (editorDesign && Buffer.byteLength(JSON.stringify(editorDesign)) > MAX_DESIGN_BYTES) ||
    (playingDesign && Buffer.byteLength(JSON.stringify(playingDesign)) > MAX_DESIGN_BYTES)
  ) {
    throw new HttpError(413, 'snapshot_too_large');
  }
  const deps = c.get('deps');
  const result = await withArtifactMutation(async () => {
    const canEdit = canAccessDraft(deps, game, principal);
    const build = deps.sqlite
      .prepare<[string, string], { id: string }>(
        "SELECT id FROM builds WHERE id = ? AND game_id = ? AND status = 'tested' AND artifact = 'present'",
      )
      .get(body.data.buildId, gameId);
    if (!build || !(await isComplete(buildDir(deps.config.gamesRoot, gameId, body.data.buildId)))) {
      throw new HttpError(404, 'snapshot_build_not_found');
    }
    if (
      (editorDesign && (!canEdit || editorDesign.buildId !== body.data.buildId)) ||
      (playingDesign && playingDesign.buildId !== body.data.buildId)
    ) {
      throw new HttpError(404, 'snapshot_build_not_found');
    }
    if (
      (snapshotPermit && !playingDesign && !editorDesign) ||
      (editorDesign && playingDesign) ||
      (body.data.sourceSnapshotId && playingDesign)
    ) {
      throw new HttpError(400, 'invalid_snapshot_design');
    }
    if (!body.data.sourceSnapshotId && !editorDesign && !playingDesign) {
      throw new HttpError(409, 'snapshot_design_required');
    }
    const presentedDesign = playingDesign ?? editorDesign;
    let permitted =
      presentedDesign && snapshotPermit
        ? await verifySnapshotPermit(
            deps,
            gameId,
            body.data.buildId,
            userId,
            c.req.raw.headers,
            snapshotPermit,
            presentedDesign,
          )
        : undefined;
    if (playingDesign && !permitted) {
      const current = await capturePlayableBuild(deps, gameId, body.data.buildId, undefined, canEdit);
      if (current.playableDesign && isDeepStrictEqual(current.playableDesign, playingDesign)) {
        permitted = {
          playableDesign: current.playableDesign,
          ...(current.playableReleaseId ? { playableReleaseId: current.playableReleaseId } : {}),
        };
      }
    }
    if (playingDesign && !permitted && !canEdit) throw new HttpError(404, 'snapshot_build_not_found');
    let playable = body.data.sourceSnapshotId
      ? await capturePlayableBuild(deps, gameId, body.data.buildId, body.data.sourceSnapshotId, canEdit)
      : (permitted ??
        (playingDesign && canEdit
          ? { playableDesign: { ...playingDesign, private: true } }
          : await capturePlayableBuild(deps, gameId, body.data.buildId, undefined, canEdit)));
    if (
      editorDesign &&
      (editorDesign.rev !== playable.playableDesign?.rev ||
        !isDeepStrictEqual(editorDesign.doc, playable.playableDesign.doc))
    ) {
      playable = { playableDesign: { ...editorDesign, private: true } };
    }
    if (!playable.playableDesign) throw new HttpError(409, 'snapshot_build_unavailable');
    return createPlaySnapshot(deps.sqlite, { ...body.data, gameId, authorId: userId, ...playable });
  });
  return c.json(result, 201);
});

snapshots.get('/:snapshotId', (c) => {
  c.header('Cache-Control', 'private, no-store');
  const { gameId, game, principal } = playableGame(c);
  const snapshotId = PlaySnapshotIdSchema.safeParse(c.req.param('snapshotId'));
  if (!snapshotId.success) throw new HttpError(404, 'snapshot_not_found');
  try {
    const deps = c.get('deps');
    const snapshot = getPlaySnapshot(deps.sqlite, gameId, snapshotId.data);
    const captured = capturedSnapshotDesign(deps, gameId, snapshot.buildId, snapshotId.data);
    if (
      !captured?.design ||
      (captured.design &&
        !canAccessDraft(deps, game, principal) &&
        (captured.design.private || !isPlayableSnapshotBuild(deps, gameId, snapshot.buildId, snapshotId.data)))
    ) {
      throw new SnapshotNotFound();
    }
    return c.json(snapshot);
  } catch (error) {
    if (error instanceof SnapshotNotFound) throw new HttpError(404, 'snapshot_not_found');
    throw error;
  }
});

const routes = new Hono<ApiBindings>();
routes.route(SNAPSHOTS_ROUTE, snapshots);

export default routes;
