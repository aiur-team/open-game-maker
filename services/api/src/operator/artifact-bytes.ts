import { and, eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { buildDir, isComplete, isServableId } from '@ogm/games-host/layout';
import { createArtifactProof } from '@ogm/games-host/artifact-proof';
import type { Context } from 'hono';
import { hasInternalCredential } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { findGameBySlugOrId } from '../games/slug.js';

/** Operator-only byte stream. Credentials and the games-host proof remain in request headers. */
export async function operatorArtifactBytes(c: Context<ApiBindings>): Promise<Response> {
  if (!hasInternalCredential(c)) return c.text('Unauthorized', 401, { 'Cache-Control': 'no-store' });
  // This endpoint is for the local operator process, never browser traffic.
  if (c.req.header('origin') || c.req.header('sec-fetch-site')) return c.notFound();
  const path = new URL(c.req.url).pathname;
  const match = /^\/internal\/operator\/games\/[^/]+\/builds\/[^/]+\/files\/(.+)$/u.exec(path);
  if (!match || match[1]!.length > 4096) return c.notFound();
  let file: string;
  try {
    const parts = match[1]!.split('/').map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\\0]/u.test(part))) return c.notFound();
    file = parts.map(encodeURIComponent).join('/');
  } catch {
    return c.notFound();
  }
  const deps = c.get('deps');
  const game = findGameBySlugOrId(deps.db, c.req.param('ref') ?? '');
  const buildId = c.req.param('buildId') ?? '';
  if (!game || !isServableId(game.id) || !isServableId(buildId)) return c.notFound();
  const currentBuild = () =>
    deps.db
      .select({ id: schema.builds.id })
      .from(schema.builds)
      .where(
        and(
          eq(schema.builds.id, buildId),
          eq(schema.builds.gameId, game.id),
          eq(schema.builds.status, 'tested'),
          eq(schema.builds.artifact, 'present'),
        ),
      )
      .get();
  if (!currentBuild() || !(await isComplete(buildDir(deps.config.gamesRoot, game.id, buildId)))) return c.notFound();
  // Completeness checks touch the filesystem; recheck credential and build after the await.
  if (!hasInternalCredential(c)) return c.text('Unauthorized', 401, { 'Cache-Control': 'no-store' });
  if (!currentBuild()) return c.notFound();
  const secret = deps.config.artifactProofSecret;
  if (!secret) return c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store' });
  const target = new URL(`/h/${game.id}/${buildId}/${file}`, deps.config.gamesOrigin);
  const headers = new Headers({ 'x-ogm-artifact-proof': createArtifactProof(secret, c.req.method, target.pathname) });
  const range = c.req.header('range');
  if (range) headers.set('range', range);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let upstream: Response;
  try {
    upstream = await fetch(target, { method: c.req.method, headers, redirect: 'manual', signal: controller.signal });
  } catch {
    return c.text('Asset unavailable', 502, { 'Cache-Control': 'no-store' });
  } finally {
    clearTimeout(timer);
  }
  const stillOperator = hasInternalCredential(c);
  if (!stillOperator || !currentBuild()) {
    void upstream.body?.cancel().catch(() => undefined);
    return stillOperator ? c.notFound() : c.text('Unauthorized', 401, { 'Cache-Control': 'no-store' });
  }
  if (![200, 206, 416].includes(upstream.status)) {
    void upstream.body?.cancel().catch(() => undefined);
    if (upstream.status === 404 && upstream.headers.get('x-ogm-artifact-status') === 'missing')
      return c.text('Not Found', 404, { 'Cache-Control': 'no-store', 'X-OGM-Artifact-Status': 'missing' });
    return upstream.status === 503 ? c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store' }) : c.notFound();
  }
  const output = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  const assetType = upstream.headers.get('content-type');
  if (assetType && assetType.length <= 256 && /^[\x20-\x7e]+$/u.test(assetType))
    output.set('X-OGM-Asset-Content-Type', assetType);
  for (const name of ['content-range', 'accept-ranges']) {
    const value = upstream.headers.get(name);
    if (value) output.set(name, value);
  }
  if (!upstream.headers.has('content-encoding')) {
    const length = upstream.headers.get('content-length');
    if (length) output.set('content-length', length);
  }
  return new Response(upstream.body, { status: upstream.status, headers: output });
}
