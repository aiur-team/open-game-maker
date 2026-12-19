import { Hono } from 'hono';
import { artifactBlobIndex, buildDir, isComplete } from '@ogm/games-host/layout';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { inspectGrant, validPreview } from './grants.js';
import { publishedBuilds } from './published.js';
import { mediaProxy } from './media-proxy.js';
import { authorizeCardMedia } from './card-media.js';
import { authorizedGrant } from './authorized-grant.js';
import { artifactBytes, liveBytes, previewBytes } from './artifact-bytes.js';
import { createFrameBinding, renewFrameBinding } from './frame-bindings.js';
import { issueAssetPass } from './asset-token.js';
import { issueLegacyFrameGrant } from './legacy-frame.js';

export const prefix = '/api/v1/artifacts';

type ArtifactAccessRequest = { gameId?: unknown; buildId?: unknown; snapshotId?: unknown };

async function allows(
  deps: AppDeps,
  body: unknown,
): Promise<{ allowed: boolean; cacheable?: boolean; selectedCardBlob?: boolean }> {
  if (!body || typeof body !== 'object') return { allowed: false };
  const request = body as { gameId?: unknown; buildId?: unknown; blob?: unknown; grant?: unknown; preview?: unknown };
  const { media, file } = body as { media?: unknown; file?: unknown };
  if (media !== undefined) {
    const { gameId, buildId } = request;
    if (typeof gameId !== 'string' || typeof buildId !== 'string') return { allowed: false };
    if (typeof media !== 'string' || typeof file !== 'string') return { allowed: false };
    return authorizeCardMedia(deps, { gameId, buildId, media, file });
  }
  if (typeof request.gameId === 'string' && typeof request.buildId === 'string' && typeof request.grant === 'string') {
    if (deps.config.allowLegacyFrameAssets !== true) return { allowed: false };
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
  .use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  })
  .get('/asset-pass', issueAssetPass)
  .post('/frame-bindings', createFrameBinding)
  .post('/frame-bindings/renew', renewFrameBinding)
  .on(['GET', 'HEAD'], '/media/*', mediaProxy)
  .on(['GET', 'HEAD'], '/bytes/*', artifactBytes)
  .on(['GET', 'HEAD'], '/preview-bytes/*', previewBytes)
  .on(['GET', 'HEAD'], '/live-bytes/*', liveBytes)
  .post('/access', async (c) => {
    const principal = c.get('principal');
    const body = (await c.req.json().catch(() => null)) as ArtifactAccessRequest | null;
    if (
      principal.kind !== 'user' ||
      typeof body?.gameId !== 'string' ||
      typeof body.buildId !== 'string' ||
      (body.snapshotId !== undefined && typeof body.snapshotId !== 'string')
    )
      return c.notFound();
    const allowed = await authorizedGrant(c.get('deps'), principal, body.gameId, body.buildId, c.req.raw.headers, {
      snapshotId: body.snapshotId,
    });
    return allowed ? c.json({ allowed: true }, 200, { 'Cache-Control': 'no-store' }) : c.notFound();
  })
  .post('/grant', async (c) => {
    const deps = c.get('deps');
    if (deps.config.allowLegacyFrameAssets !== true) return c.notFound();
    const body = (await c.req.json().catch(() => null)) as ArtifactAccessRequest | null;
    if (
      typeof body?.gameId !== 'string' ||
      typeof body.buildId !== 'string' ||
      (body.snapshotId !== undefined && typeof body.snapshotId !== 'string')
    )
      return c.notFound();
    const grant = await issueLegacyFrameGrant(c, body.gameId, body.buildId, body.snapshotId);
    if (!grant) return c.notFound();
    const url = new URL(
      `/d/${encodeURIComponent(body.gameId)}/${encodeURIComponent(body.buildId)}/${grant}/`,
      deps.config.gamesOrigin,
    ).href;
    return c.json({ grant, url });
  })
  .post('/authorize', async (c) => {
    const deps = c.get('deps');
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === 'object' && typeof body.gameId === 'string' && typeof body.preview === 'string') {
      const previewAccessId =
        deps.config.allowLegacyFrameAssets === true
          ? await validPreview(deps, body.gameId, body.preview).catch(() => null)
          : null;
      return c.json({ allowed: !!previewAccessId, ...(previewAccessId ? { previewAccessId } : {}) }, 200, {
        'Cache-Control': 'no-store',
      });
    }
    const result = await allows(deps, body).catch(() => ({ allowed: false }));
    return c.json(result, 200, { 'Cache-Control': 'no-store' });
  });
