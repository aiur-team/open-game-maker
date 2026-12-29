import { DesignDocSchema, PlaySnapshotIdSchema, SNAPSHOTS_ROUTE } from '@ogm/contracts';
import { Hono } from 'hono';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { readBoundedBody } from '../app/read-body.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { authorizedGame, authorizedGameById } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { readSnapshotRequest } from '../snapshots/request.js';
import { createPlaySnapshot, getPlaySnapshot } from '../snapshots/store.js';
import { countMoment, MAX_ACCESS_BYTES, requireMomentRoom } from './limits.js';
import { liveDesign, momentDesign } from './open.js';

export const prefix = '/api/v1';

/** The moment as kept, if it opens here now. */
function openMoment(deps: AppDeps, game: GameRow, snapshotId: string) {
  if (!PlaySnapshotIdSchema.safeParse(snapshotId).success) return undefined;
  const row = deps.sqlite
    .prepare<[string, string], { build_id: string }>('SELECT build_id FROM play_snapshots WHERE game_id = ? AND id = ?')
    .get(game.id, snapshotId);
  const design = row && momentDesign(deps, game, snapshotId, row.build_id);
  return design ? { snapshot: getPlaySnapshot(deps.sqlite, game.id, snapshotId), design } : undefined;
}

const AccessBody = z.object({ gameId: z.string(), buildId: z.string(), snapshotId: z.string() });

function readJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

/**
 * Prod only: keeping and opening a moment of the live version (#3738). Prod has no drafts and no build folders, so the
 * only design it can keep is the one it serves; what a sender presents has to be exactly that.
 */
const routes = new Hono<ApiBindings>()
  .post(SNAPSHOTS_ROUTE, async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    countMoment(deps, principal.userId);
    const data = await readSnapshotRequest(c);
    const { buildId, editorDesign, playingDesign, snapshotPermit, sourceSnapshotId } = data;
    if (editorDesign && !canAccessDraft(deps, game, principal)) throw new HttpError(404, 'snapshot_build_not_found');
    if (
      (snapshotPermit && !playingDesign && !editorDesign) ||
      (editorDesign && playingDesign) ||
      (sourceSnapshotId && playingDesign)
    )
      throw new HttpError(400, 'invalid_snapshot_design');
    if (!sourceSnapshotId && !editorDesign && !playingDesign) throw new HttpError(409, 'snapshot_design_required');
    const live = liveDesign(deps, game, buildId);
    if (!live) throw new HttpError(404, 'snapshot_build_not_found');
    const kept = sourceSnapshotId ? momentDesign(deps, game, sourceSnapshotId, buildId) : live.design;
    if (!kept) throw new HttpError(404, 'snapshot_not_found');
    const design = { rev: kept.rev, buildId, doc: DesignDocSchema.parse(kept.doc) };
    const presented = playingDesign ?? editorDesign;
    if (presented && !isDeepStrictEqual(presented, design)) throw new HttpError(404, 'snapshot_build_not_found');
    const size = [JSON.stringify(data.save.data ?? null), JSON.stringify(design), data.save.thumbnail ?? ''];
    requireMomentRoom(deps.sqlite, principal.userId, Buffer.byteLength(size.join('')));
    const snapshot = createPlaySnapshot(deps.sqlite, {
      ...data,
      gameId: game.id,
      authorId: principal.userId,
      playableDesign: design,
      playableReleaseId: live.releaseId,
    });
    return c.json(snapshot, 201);
  })
  .get(`${SNAPSHOTS_ROUTE}/:snapshotId`, (c) => {
    c.header('Cache-Control', 'private, no-store');
    const game = authorizedGame(c, 'game.play');
    const moment = openMoment(c.get('deps'), game, c.req.param('snapshotId'));
    if (!moment) throw new HttpError(404, 'snapshot_not_found');
    return c.json(moment.snapshot);
  })
  // The app asks this once a minute while a moment is open, so that lost access closes it. Prod answers for moments only.
  .post('/artifacts/access', async (c) => {
    requirePrincipal(c, ['user']);
    const bytes = await readBoundedBody(c.req.raw, MAX_ACCESS_BYTES, 'payload_too_large');
    const body = AccessBody.safeParse(readJson(bytes));
    if (!body.success) throw new HttpError(400, 'invalid_request');
    const { gameId, buildId, snapshotId } = body.data;
    const game = authorizedGameById(c, 'game.play', gameId);
    if (openMoment(c.get('deps'), game, snapshotId)?.snapshot.buildId !== buildId) return c.notFound();
    return c.json({ allowed: true }, 200, { 'Cache-Control': 'no-store' });
  });

export default routes;
