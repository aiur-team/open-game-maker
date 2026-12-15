import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedPreview } from './authorized-preview.js';
import { authorizedLive } from './authorized-live.js';
import { matchingFrameBinding } from './frame-bindings.js';
import { allowedAppOrigin } from './app-origin.js';
import { currentArtifactSession } from './current-session.js';
import { createArtifactProof } from '@ogm/games-host/artifact-proof';

// The response is always an attachment: untrusted game HTML and scripts must never execute on the app origin.
export async function artifactBytes(c: Context<ApiBindings>): Promise<Response> {
  return serveArtifactBytes(c, 'build');
}

export async function previewBytes(c: Context<ApiBindings>): Promise<Response> {
  return serveArtifactBytes(c, 'preview');
}

export async function liveBytes(c: Context<ApiBindings>): Promise<Response> {
  return serveArtifactBytes(c, 'live');
}

async function serveArtifactBytes(c: Context<ApiBindings>, kind: 'build' | 'preview' | 'live'): Promise<Response> {
  const fetchSite = c.req.header('sec-fetch-site');
  const origin = c.req.header('origin');
  if (
    (fetchSite && fetchSite !== 'same-origin') ||
    !allowedAppOrigin(c.get('deps'), origin) ||
    c.req.header('x-ogm-artifact-request') !== '1'
  )
    return c.notFound();
  const prefix = kind === 'build' ? 'bytes' : `${kind}-bytes`;
  const path = new URL(c.req.url).pathname.slice(`/api/v1/artifacts/${prefix}/`.length);
  const pattern =
    kind === 'build'
      ? /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/(.+)$/u
      : kind === 'preview'
        ? /^([A-Za-z0-9_-]+)\/([1-9]\d{0,15})\/(preview-[0-9a-f-]{36})\/(.+)$/u
        : /^([A-Za-z0-9_-]+)\/([1-9]\d{0,15})\/([0-9a-f-]{36})\/(.+)$/u;
  const match = pattern.exec(path);
  if (!match) return c.notFound();
  const gameId = match[1]!;
  const ticket = kind !== 'build' ? match[2]! : '';
  const buildId = match[kind !== 'build' ? 3 : 2]!;
  const rawFile = match[kind !== 'build' ? 4 : 3]!;
  const binding = matchingFrameBinding(c, kind, gameId, buildId, ticket);
  if (!binding) return c.notFound();
  let file: string;
  try {
    const parts = rawFile.split('/').map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/u.test(part) || part.includes('\0')))
      return c.notFound();
    file = parts.map(encodeURIComponent).join('/');
  } catch {
    return c.notFound();
  }
  const authorize = () =>
    kind === 'preview'
      ? authorizedPreview(c.get('deps'), c.get('principal'), gameId, ticket, buildId)
      : kind === 'live'
        ? authorizedLive(c.get('deps'), c.get('principal'), gameId, ticket, buildId)
        : authorizedGrant(c.get('deps'), c.get('principal'), gameId, buildId, c.req.raw.headers, {
            existingFrame: true,
            snapshotId: binding.snapshotId,
          });
  let allowed = await authorize();
  if (!allowed || !currentArtifactSession(c) || !matchingFrameBinding(c, kind, gameId, buildId, ticket))
    return c.notFound();
  const secret = c.get('deps').config.artifactProofSecret;
  if (!secret) return c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store' });
  const range = c.req.header('range');
  let response: Response;
  for (let attempt = 0; ; attempt += 1) {
    const hostPath =
      kind === 'live'
        ? `/hl/${gameId}/${allowed}/${buildId}/${file}`
        : `/${kind === 'preview' ? 'hp' : 'h'}/${gameId}/${buildId}/${file}`;
    const target = new URL(hostPath, c.get('deps').config.gamesOrigin);
    if (file === 'index.html') {
      if (c.req.query('frameObserver') === '2') target.searchParams.set('frameObserver', '2');
      if (c.req.query('entryAudio') === 'hold') target.searchParams.set('entryAudio', 'hold');
    }
    const headers = new Headers({
      'x-ogm-artifact-proof': createArtifactProof(secret, c.req.method, target.pathname + target.search),
    });
    if (range) headers.set('range', range);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      response = await fetch(target, {
        method: c.req.method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      return c.text('Asset unavailable', 502, { 'Cache-Control': 'no-store' });
    } finally {
      clearTimeout(timer);
    }
    const usable = [200, 206, 416].includes(response.status);
    const missing = response.status === 404 && response.headers.get('x-ogm-artifact-status') === 'missing';
    if (!usable && !missing && !(kind === 'live' && response.status === 404)) {
      await response.body?.cancel();
      return response.status === 503
        ? c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store', 'Retry-After': '1' })
        : c.notFound();
    }
    const stillAllowed = await authorize();
    const valid = stillAllowed && currentArtifactSession(c) && matchingFrameBinding(c, kind, gameId, buildId, ticket);
    if (usable && valid && stillAllowed === allowed) break;
    void response.body?.cancel().catch(() => undefined);
    if (missing && valid && stillAllowed === allowed)
      return c.text('Not Found', 404, { 'Cache-Control': 'no-store', 'X-OGM-Artifact-Status': 'missing' });
    // Opening the same live generation again can rotate its internal capability while a fetch is in flight.
    if (!valid || typeof stillAllowed !== 'string' || stillAllowed === allowed || attempt > 0) return c.notFound();
    allowed = stillAllowed;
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
  const assetType = response.headers.get('content-type');
  if (assetType && assetType.length <= 256 && /^[\x20-\x7e]+$/u.test(assetType))
    output.set('X-OGM-Asset-Content-Type', assetType);
  const transformed = response.headers.get('x-ogm-transformed-integrity');
  if (response.status === 200 || response.status === 206) {
    const valid =
      transformed === 'identity' ||
      transformed === 'unverifiable' ||
      (response.status === 200 &&
        typeof transformed === 'string' &&
        /^sha256-[A-Za-z0-9+/]{43}= sha384-[A-Za-z0-9+/]{64} sha512-[A-Za-z0-9+/]{86}==;sha256-[A-Za-z0-9+/]{43}=$/u.test(
          transformed,
        ));
    if (!valid) {
      await response.body?.cancel();
      return c.text('Asset unavailable', 502, { 'Cache-Control': 'no-store' });
    }
    output.set('X-OGM-Transformed-Integrity', transformed!);
  }
  for (const name of ['content-range', 'accept-ranges']) {
    const value = response.headers.get(name);
    if (value) output.set(name, value);
  }
  if (!response.headers.has('content-encoding')) {
    const length = response.headers.get('content-length');
    if (length) output.set('content-length', length);
  }
  return new Response(response.body, { status: response.status, headers: output });
}
