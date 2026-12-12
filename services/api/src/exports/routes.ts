import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { exportRequestSchema } from '@ogm/contracts/handheld';
import { resolveFile } from '@ogm/games-host/layout';
import { authorize } from '@ogm/policy';
import { Hono, type Context } from 'hono';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { streamMedia } from '../catalog/byte-range.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
import { assemble, compat } from './assemble.js';
import { exportDirectory, layoutDirectory, readRecord } from './store.js';

export const prefix = '/api/v1';

type ApiContext = Context<ApiBindings>;
const compatQuery = exportRequestSchema.pick({ target: true });
const exportLimits = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();
const zipType = 'application/zip';
const jsonType = 'application/json; charset=utf-8';
const binaryType = 'application/octet-stream';
const noStore = 'private, no-store';

function routeParam(c: ApiContext, name: 'gameId' | 'exportId'): string {
  const value = c.req.param(name);
  if (!value) throw new HttpError(400, 'invalid_request');
  return value;
}

function playableGame(c: ApiContext) {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  const actor = actorFromPrincipal(principal);
  const game = findVisibleGame(deps.db, routeParam(c, 'gameId'), actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, principal.userId),
      gameAccess: getGameAccess(deps.db, game.id, principal.userId),
    }),
  );
  const mayShare = game.ownerId === principal.userId && authorize(actor, 'game.publish', { ownerId: game.ownerId }).ok;
  return { deps, game, userId: principal.userId, mayShare };
}

function allowExport(deps: AppDeps, userId: string): boolean {
  let limit = exportLimits.get(deps);
  if (!limit) {
    limit = createRateLimiter(10, 60_000);
    exportLimits.set(deps, limit);
  }
  return limit(userId);
}

async function ownedExport(c: ApiContext) {
  const principal = requirePrincipal(c, ['user']);
  const gameId = routeParam(c, 'gameId');
  const gamesRoot = c.get('deps').config.gamesRoot;
  const record = await readRecord(gamesRoot, routeParam(c, 'exportId'));
  if (!record || record.userId !== principal.userId || record.response.gameId !== gameId) {
    throw new HttpError(404, 'export_not_found');
  }
  if (Date.parse(record.response.expiresAt) <= Date.now()) throw new HttpError(410, 'export_expired');
  const root =
    record.response.mode === 'personal'
      ? exportDirectory(gamesRoot, record.response.exportId)
      : layoutDirectory(gamesRoot, record.layoutKey);
  return { root, response: record.response };
}

function filePath(c: ApiContext): { encoded: string; decoded: string } {
  const pathname = new URL(c.req.url).pathname;
  const encoded = /^\/api\/v1\/games\/[^/]+\/exports\/[^/]+\/files\/(.*)$/u.exec(pathname)?.[1];
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded ?? '');
  } catch {
    throw new HttpError(400, 'invalid_export_path');
  }
  if (decoded.split('/').some((segment) => !segment.trim() || segment === '.' || segment === '..')) {
    throw new HttpError(400, 'invalid_export_path');
  }
  if (!encoded || decoded.includes('\\') || decoded.includes('\0')) throw new HttpError(400, 'invalid_export_path');
  return { encoded, decoded };
}

async function streamExportFile(c: ApiContext, root: string, file: string, mime: string): Promise<Response> {
  const path = await resolveFile(root, file);
  if (!path) throw new HttpError(404, 'export_file_not_found');
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new HttpError(404, 'export_file_not_found');
    throw error;
  });
  if (!info.isFile()) throw new HttpError(404, 'export_file_not_found');
  const response = streamMedia({ path, bytes: info.size, mime }, c.req.header('range'));
  response.headers.set('Cache-Control', noStore);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

export default new Hono<ApiBindings>()
  .get('/games/:gameId/exports/compat', async (c) => {
    c.header('Cache-Control', noStore);
    const { deps, game, userId, mayShare } = playableGame(c);
    const { target } = parseQuery(c, compatQuery);
    if (!allowExport(deps, userId)) throw new HttpError(429, 'rate_limited');
    return c.json(await compat(deps, game, target, mayShare));
  })
  .post('/games/:gameId/exports', async (c) => {
    c.header('Cache-Control', noStore);
    const { deps, game, userId, mayShare } = playableGame(c);
    if (!allowExport(deps, userId)) throw new HttpError(429, 'rate_limited');
    const request = await parseBody(c, exportRequestSchema);
    if (request.mode === 'shareable' && !mayShare) throw new HttpError(403, 'forbidden');
    const response = await assemble(deps, game, userId, request);
    return c.json(response, response.reused ? 200 : 201);
  })
  .get('/games/:gameId/exports/:exportId/download', async (c) => {
    c.header('Cache-Control', noStore);
    const { root, response: record } = await ownedExport(c);
    const file = record.mode === 'personal' ? 'personal.zip' : 'shareable.zip';
    const response = await streamExportFile(c, root, file, zipType);
    response.headers.set('Content-Disposition', `attachment; filename="${record.fileName}"`);
    return response;
  })
  .get('/games/:gameId/exports/:exportId/files/*', async (c) => {
    c.header('Cache-Control', noStore);
    const { root, response: record } = await ownedExport(c);
    const { encoded, decoded } = filePath(c);
    const lower = decoded.toLowerCase();
    if (record.mode === 'shareable' && lower === 'ogm/pair.json') throw new HttpError(404, 'export_file_not_found');
    const response = await streamExportFile(
      c,
      join(root, 'sd'),
      encoded,
      lower.endsWith('.json') ? jsonType : binaryType,
    );
    if (!lower.endsWith('.json')) response.headers.set('Content-Disposition', 'attachment');
    return response;
  });
