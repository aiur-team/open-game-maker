import { Hono } from 'hono';
import { artifactBlobIndex, buildDir, isComplete } from '@ogm/games-host/layout';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { inspectGrant, validPreview } from './grants.js';
import { publishedBuilds } from './published.js';
import { mediaProxy } from './media-proxy.js';
import { authorizedGrant } from './authorized-grant.js';
import { artifactBytes } from './artifact-bytes.js';

export const prefix = '/api/v1/artifacts';

async function allows(deps: AppDeps, body: unknown): Promise<{ allowed: boolean; cacheable?: boolean }> {
  if (!body || typeof body !== 'object') return { allowed: false };
  const request = body as { gameId?: unknown; buildId?: unknown; blob?: unknown; grant?: unknown; preview?: unknown };
  if (typeof request.gameId === 'string' && typeof request.buildId === 'string' && typeof request.grant === 'string') {
    const grant = await inspectGrant(deps, request.grant, request.gameId, request.buildId);
    const allowed =
      grant.allowed && (await isComplete(buildDir(deps.config.gamesRoot, request.gameId, request.buildId)));
    return { allowed, ...(allowed && grant.cacheable ? { cacheable: true } : {}) };
  }
  const builds = publishedBuilds(deps).filter((build) => build.visibility === 'listed');
  if (typeof request.gameId === 'string' && typeof request.buildId === 'string' && request.blob === undefined) {
    if (!builds.some((b) => b.game_id === request.gameId && b.build_id === request.buildId)) return { allowed: false };
    return { allowed: await isComplete(buildDir(deps.config.gamesRoot, request.gameId, request.buildId)) };
  }
  if (typeof request.blob !== 'string' || !/^[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(request.blob))
    return { allowed: false };
  const blob = request.blob;
  for (const build of builds) {
    const directory = buildDir(deps.config.gamesRoot, build.game_id, build.build_id);
    if (!(await isComplete(directory))) continue;
    if ((await artifactBlobIndex(directory, build.game_id, build.build_id)).names.has(blob)) return { allowed: true };
  }
  return { allowed: false };
}

export default new Hono<ApiBindings>()
  .on(['GET', 'HEAD'], '/media/*', mediaProxy)
  .on(['GET', 'HEAD'], '/bytes/*', artifactBytes)
  .post('/authorize', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === 'object' && typeof body.gameId === 'string' && typeof body.preview === 'string') {
      const previewAccessId = await validPreview(c.get('deps'), body.gameId, body.preview).catch(() => null);
      return c.json({ allowed: !!previewAccessId, ...(previewAccessId ? { previewAccessId } : {}) }, 200, {
        'Cache-Control': 'no-store',
      });
    }
    const result = await allows(c.get('deps'), body).catch(() => ({ allowed: false }));
    return c.json(result, 200, { 'Cache-Control': 'no-store' });
  })
  .post('/grant', async (c) => {
    const principal = c.get('principal');
    const body = (await c.req.json().catch(() => null)) as {
      gameId?: unknown;
      buildId?: unknown;
      snapshotId?: unknown;
    } | null;
    if (principal.kind !== 'user' || typeof body?.gameId !== 'string' || typeof body.buildId !== 'string')
      return c.notFound();
    const deps = c.get('deps');
    const token = await authorizedGrant(
      deps,
      principal,
      body.gameId,
      body.buildId,
      c.req.raw.headers,
      typeof body.snapshotId === 'string' ? body.snapshotId : undefined,
    );
    if (!token) return c.notFound();
    return c.json(
      {
        grant: token,
        url: `${deps.config.gamesOrigin.replace(/\/$/u, '')}/d/${body.gameId}/${body.buildId}/${token}/`,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  });
