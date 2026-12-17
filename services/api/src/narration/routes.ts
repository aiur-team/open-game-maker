import { resourceOrigin } from '../app/browser-origins.js';
import { Hono } from 'hono';
import { Readable } from 'node:stream';
import { serveAuthorizedBlob, type BlobHash } from '@ogm/blob-store';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { requireMeteredDispatch } from '../gameplay/policy.js';
import { findGame } from '../games/games.js';
import { authorizedGame } from '../games/authorize.js';
import { getNarrationRenderer, NarrationLine } from './render.js';
import { gameHasNarrationBlob, registerNarrationBlobs } from './access.js';
import { requireBlobSession } from '../blobs/session.js';

export const prefix = '/api/v1/games';

const renderBody = z.object({ lines: z.array(NarrationLine).min(1).max(25) }).strict();

export default new Hono<ApiBindings>()
  .post('/:gameId/narration/render', async (c) => {
    const principal = requirePrincipal(c, ['user', 'service']);
    const deps = c.get('deps');
    const gameId = c.req.param('gameId');

    if (principal.kind === 'user') {
      authorizedGame(c, 'game.edit');
    } else if (principal.service !== 'builder') {
      throw new HttpError(403, 'forbidden');
    } else {
      findGame(deps.db, gameId);
    }

    requireMeteredDispatch(c);
    const renderer = getNarrationRenderer(deps);
    if (!renderer) throw new HttpError(503, 'narration_unavailable');
    const { lines } = await parseBody(c, renderBody);
    const result = await renderer.renderLines(lines);
    registerNarrationBlobs(
      deps.sqlite,
      gameId,
      result.flatMap((item) => ('key' in item ? [item.audio_id, item.alignment_id] : [])),
    );
    return c.json(
      result.map((item) => {
        if (!('key' in item)) return item;
        const url = (id: string) =>
          new URL(
            `/api/v1/games/${encodeURIComponent(gameId)}/narration/blobs/${id.slice(7)}`,
            resourceOrigin(deps.config, c.req.raw),
          ).href;
        return { ...item, audio_url: url(item.audio_id), alignment_url: url(item.alignment_id) };
      }),
    );
  })
  .get('/:gameId/narration/blobs/:hex', async (c) => {
    const principal = requirePrincipal(c, ['user', 'service']);
    const deps = c.get('deps');
    const gameId = c.req.param('gameId');
    if (principal.kind === 'user') {
      requireBlobSession(c);
      authorizedGame(c, 'game.edit');
    } else if (principal.service !== 'builder') throw new HttpError(403, 'forbidden');
    else findGame(deps.db, gameId);
    const hex = c.req.param('hex');
    if (!/^[0-9a-f]{64}$/u.test(hex)) throw new HttpError(404, 'blob_not_found');
    const hash = `sha256:${hex}` as BlobHash;
    if (!gameHasNarrationBlob(deps.sqlite, gameId, hash)) throw new HttpError(404, 'blob_not_found');
    const result = await serveAuthorizedBlob(deps.blobStore, hash);
    const body = result.stream ? (Readable.toWeb(result.stream as Readable) as ReadableStream) : null;
    return new Response(body, { status: result.status, headers: result.headers });
  });
