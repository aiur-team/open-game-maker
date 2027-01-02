import { Hono } from 'hono';
import { isDeepStrictEqual } from 'node:util';

import { PlaySnapshotIdSchema, SNAPSHOTS_ROUTE } from '@ogm/contracts';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import type { ApiBindings } from '../app/types.js';
import { findVisibleGame, getGameAccess, hasGameGrant, ownerFor } from '../games/games.js';
import { capturePlayableBuild } from './capture-build.js';
import { capturedSnapshotDesign, isPlayableSnapshotBuild } from './playable-build.js';
import { verifySnapshotPermit } from './permit.js';
import { readSnapshotRequest } from './request.js';
import { SnapshotNotFound, createPlaySnapshot, getPlaySnapshot } from './store.js';

export const prefix = '/api/v1';

type Context = Parameters<typeof requirePrincipal>[0];

/** Anyone who may play the game may keep or open a moment of it, as with saves. */
function playableGame(c: Context) {
  const principal = requirePrincipal(c, ['user']);
  const db = c.get('deps').db;
  const game = findVisibleGame(db, c.req.param('gameId') ?? '', actorFromPrincipal(principal));
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: ownerFor(db, game, principal.userId),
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
  const data = await readSnapshotRequest(c);
  const { editorDesign, playingDesign, snapshotPermit } = data;
  const deps = c.get('deps');
  const result = await withArtifactMutation(async () => {
    const canEdit = canAccessDraft(deps, game, principal);
    const build = deps.sqlite
      .prepare<[string, string], { id: string }>(
        "SELECT id FROM builds WHERE id = ? AND game_id = ? AND status = 'tested' AND artifact = 'present'",
      )
      .get(data.buildId, gameId);
    if (!build || !(await isComplete(buildDir(deps.config.gamesRoot, gameId, data.buildId)))) {
      throw new HttpError(404, 'snapshot_build_not_found');
    }
    if (
      (editorDesign && (!canEdit || editorDesign.buildId !== data.buildId)) ||
      (playingDesign && playingDesign.buildId !== data.buildId)
    ) {
      throw new HttpError(404, 'snapshot_build_not_found');
    }
    if (
      (snapshotPermit && !playingDesign && !editorDesign) ||
      (editorDesign && playingDesign) ||
      (data.sourceSnapshotId && playingDesign)
    ) {
      throw new HttpError(400, 'invalid_snapshot_design');
    }
    if (!data.sourceSnapshotId && !editorDesign && !playingDesign) {
      throw new HttpError(409, 'snapshot_design_required');
    }
    const presentedDesign = playingDesign ?? editorDesign;
    let permitted =
      presentedDesign && snapshotPermit
        ? await verifySnapshotPermit(
            deps,
            gameId,
            data.buildId,
            userId,
            c.req.raw.headers,
            snapshotPermit,
            presentedDesign,
          )
        : undefined;
    if (playingDesign && !permitted) {
      const current = await capturePlayableBuild(deps, gameId, data.buildId, undefined, canEdit);
      if (current.playableDesign && isDeepStrictEqual(current.playableDesign, playingDesign)) {
        permitted = {
          playableDesign: current.playableDesign,
          ...(current.playableReleaseId ? { playableReleaseId: current.playableReleaseId } : {}),
        };
      }
    }
    if (playingDesign && !permitted && !canEdit) throw new HttpError(404, 'snapshot_build_not_found');
    let playable = data.sourceSnapshotId
      ? await capturePlayableBuild(deps, gameId, data.buildId, data.sourceSnapshotId, canEdit)
      : (permitted ??
        (playingDesign && canEdit
          ? { playableDesign: { ...playingDesign, private: true } }
          : await capturePlayableBuild(deps, gameId, data.buildId, undefined, canEdit)));
    if (
      editorDesign &&
      (editorDesign.rev !== playable.playableDesign?.rev ||
        !isDeepStrictEqual(editorDesign.doc, playable.playableDesign.doc))
    ) {
      playable = { playableDesign: { ...editorDesign, private: true } };
    }
    if (!playable.playableDesign) throw new HttpError(409, 'snapshot_build_unavailable');
    return createPlaySnapshot(deps.sqlite, { ...data, gameId, authorId: userId, ...playable });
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
