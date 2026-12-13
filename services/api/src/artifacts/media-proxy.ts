import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { streamMedia } from '../catalog/byte-range.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedCardTrailer } from './card-trailer.js';
import { loadingFallback } from './loading-fallback.js';

// Only media is exposed on the app origin. Game HTML and scripts must remain on the isolated games origin.
const MEDIA_PATH =
  /^\/d\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/((?:media\/[A-Za-z0-9_./-]+|a\/[a-f0-9]{64})\.(?:png|webp|avif|svg|mp3|mp4))$/u;
const TYPES: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

export async function mediaProxy(c: Context<ApiBindings>): Promise<Response> {
  const path = new URL(c.req.url).pathname.slice('/api/v1/artifacts/media'.length);
  const match = MEDIA_PATH.exec(path);
  if (!match || path.split('/').some((part) => part === '.' || part === '..')) return c.notFound();
  const [, gameId, buildId, file] = match;
  const loadingPreview = c.req.query('loadingPreview') === '1';
  if (loadingPreview && !file!.endsWith('.png')) return c.notFound();
  const token = await authorizedGrant(c.get('deps'), c.get('principal'), gameId!, buildId!, c.req.raw.headers);
  if (!token) {
    if (file !== 'media/trailer-landscape.mp4') return c.notFound();
    const trailer = await authorizedCardTrailer(c.get('deps'), c.get('principal'), gameId!, buildId!);
    if (!trailer) return c.notFound();
    const result =
      c.req.method === 'HEAD'
        ? new Response(null, {
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': String(trailer.bytes),
              'Content-Type': trailer.mime,
            },
          })
        : streamMedia(trailer, c.req.header('range'));
    result.headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    result.headers.set('X-Content-Type-Options', 'nosniff');
    result.headers.set('Cache-Control', 'no-store');
    result.headers.set('Access-Control-Allow-Origin', '*');
    result.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    result.headers.set('Referrer-Policy', 'no-referrer');
    return result;
  }
  const origin = new URL(c.get('deps').config.gamesOrigin).origin;
  const target = new URL(`/d/${gameId}/${buildId}/${token}/${file}`, origin);
  if (target.origin !== origin) return c.notFound();
  const headers = new Headers();
  const range = c.req.header('range');
  if (range && !loadingPreview) headers.set('range', range);
  let response: Response;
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
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      });
    }
    return c.notFound();
  }
  const output = new Headers({
    'Content-Type': TYPES[path.split('.').at(-1)!]!,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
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
