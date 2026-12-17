import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { streamMedia } from '../catalog/byte-range.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedCardTrailer } from './card-trailer.js';
import { authorizedPreview } from './authorized-preview.js';
import { allowedArtifactRequest, allowedPassiveMedia } from './app-origin.js';
import { createArtifactProof } from '@ogm/games-host/artifact-proof';
import { loadingFallback } from './loading-fallback.js';
import { currentArtifactSession } from './current-session.js';
import { sessionHeaders } from './asset-token.js';
import { artifactEpoch } from './session-grants.js';
import { issueLegacyFrameGrant } from './legacy-frame.js';

// Only media may be rendered directly. Game HTML and scripts remain on the isolated games origin.
const MEDIA_FILE = '(.+)';
const MEDIA_PATH = new RegExp(`^/d/([A-Za-z0-9_-]+)/([A-Za-z0-9_-]+)/${MEDIA_FILE}$`, 'u');
const PREVIEW_MEDIA_PATH = new RegExp(
  `^/p/([A-Za-z0-9_-]+)/([1-9]\\d{0,15})/(preview-[0-9a-f-]{36})/${MEDIA_FILE}$`,
  'u',
);
const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

export async function mediaProxy(c: Context<ApiBindings>): Promise<Response> {
  const path = new URL(c.req.url).pathname.slice('/api/v1/artifacts/media'.length);
  const preview = PREVIEW_MEDIA_PATH.exec(path);
  const match = preview ?? MEDIA_PATH.exec(path);
  if (!match || path.split('/').some((part) => part === '.' || part === '..')) return c.notFound();
  // A passive image on the cross-site asset origin needs a cross-origin resource policy; its URL holds the pass.
  const passive = c.get('assetAuthenticated') ? 'cross-origin' : 'same-site';
  const protection = allowedPassiveMedia(c, 'image') ? passive : allowedArtifactRequest(c) ? 'same-origin' : null;
  if (!protection) return c.notFound();
  const gameId = match[1]!;
  const principal = c.get('principal');
  if (principal.kind !== 'user') return c.notFound();
  const deps = c.get('deps');
  const userEpoch = artifactEpoch(deps.db, 'user', principal.userId);
  const gameEpoch = artifactEpoch(deps.db, 'game', gameId);
  const stillAuthorized = () =>
    userEpoch === artifactEpoch(deps.db, 'user', principal.userId) &&
    gameEpoch === artifactEpoch(deps.db, 'game', gameId);
  const ticket = preview ? match[2]! : '';
  const buildId = match[preview ? 3 : 2]!;
  let file: string;
  let extension: string;
  try {
    const segments = match[preview ? 4 : 3]!.split('/').map(decodeURIComponent);
    if (
      segments.some(
        (part) =>
          !part ||
          part === '.' ||
          part === '..' ||
          /[/\\]/u.test(part) ||
          [...part].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
      )
    )
      return c.notFound();
    if (!segments.at(-1)!.includes('.')) return c.notFound();
    extension = segments.at(-1)!.split('.').at(-1)!.toLowerCase();
    if (!Object.hasOwn(TYPES, extension)) return c.notFound();
    if (protection === passive && !TYPES[extension]!.startsWith('image/')) return c.notFound();
    file = segments.map(encodeURIComponent).join('/');
  } catch {
    return c.notFound();
  }
  const loadingPreview = c.req.query('loadingPreview') === '1';
  if (loadingPreview && extension !== 'png') return c.notFound();
  const authorize = async () => {
    if (preview) return authorizedPreview(deps, principal, gameId, ticket, buildId);
    if (await authorizedGrant(deps, principal, gameId, buildId, sessionHeaders(c))) return true;
    // A selected early-access card trailer is readable without access to the rest of its build.
    return file === 'media/trailer-landscape.mp4' && !!(await authorizedCardTrailer(deps, principal, gameId, buildId));
  };
  if (!(await authorize()) || !currentArtifactSession(c) || !stillAuthorized()) return c.notFound();
  const secret = deps.config.artifactProofSecret;
  const legacy = !secret && !preview && deps.config.allowLegacyFrameAssets === true;
  const grant = legacy ? await issueLegacyFrameGrant(c, gameId, buildId) : null;
  const trailer =
    legacy && !grant && file === 'media/trailer-landscape.mp4'
      ? await authorizedCardTrailer(deps, principal, gameId, buildId)
      : null;
  if (!secret && !grant && !trailer) return c.text('Media unavailable', 503, { 'Cache-Control': 'no-store' });
  const origin = new URL(c.get('deps').config.gamesOrigin).origin;
  const target = new URL(
    grant ? `/d/${gameId}/${buildId}/${grant}/${file}` : `/${preview ? 'hp' : 'h'}/${gameId}/${buildId}/${file}`,
    origin,
  );
  if (target.origin !== origin) return c.notFound();
  const headers = new Headers();
  if (secret) headers.set('x-ogm-artifact-proof', createArtifactProof(secret, c.req.method, target.pathname));
  const range = c.req.header('range');
  if (range && !loadingPreview) headers.set('range', range);
  let response: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    if (trailer) {
      response =
        c.req.method === 'HEAD'
          ? new Response(null, {
              headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(trailer.bytes) },
            })
          : streamMedia(trailer, range);
    } else {
      response = await fetch(target, {
        method: c.req.method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    }
  } catch {
    return c.text('Media unavailable', 502);
  } finally {
    clearTimeout(timer);
  }
  if (![200, 206, 416].includes(response.status)) {
    await response.body?.cancel();
    if (response.status === 503) {
      return c.text('Media unavailable', 503, {
        'Retry-After': '1',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': protection,
      });
    }
    return c.notFound();
  }
  if (!(await authorize()) || !currentArtifactSession(c) || !stillAuthorized()) {
    await response.body?.cancel();
    return c.notFound();
  }
  const output = new Headers({
    'Content-Type': TYPES[extension]!,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': protection,
    'Referrer-Policy': 'no-referrer',
  });
  if (loadingPreview) {
    if (response.status !== 200) {
      await response.body?.cancel();
      return c.text('Media unavailable', 502, { 'Cache-Control': 'no-store' });
    }
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers: output });
    const bodyTimer = setTimeout(() => controller.abort(), 30_000);
    let image: Uint8Array | null;
    try {
      image = await loadingFallback(response);
    } finally {
      clearTimeout(bodyTimer);
    }
    if (!image) return c.text('Media unavailable', 503, { 'Cache-Control': 'no-store', 'Retry-After': '1' });
    if (!(await authorize()) || !currentArtifactSession(c) || !stillAuthorized()) return c.notFound();
    return new Response(new Uint8Array(image), { status: 200, headers: output });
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
