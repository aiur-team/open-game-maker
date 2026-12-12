import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { authorizedGrant } from './authorized-grant.js';
import { createArtifactProof } from '@ogm/games-host/artifact-proof';

// The response is always an attachment: untrusted game HTML and scripts must never execute on the app origin.
export async function artifactBytes(c: Context<ApiBindings>): Promise<Response> {
  const fetchSite = c.req.header('sec-fetch-site');
  const origin = c.req.header('origin');
  if (
    (fetchSite && fetchSite !== 'same-origin') ||
    (origin && origin !== c.get('deps').config.appOrigin) ||
    c.req.header('x-ogm-artifact-request') !== '1'
  )
    return c.notFound();
  const path = new URL(c.req.url).pathname.slice('/api/v1/artifacts/bytes/'.length);
  const match = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/(.+)$/u.exec(path);
  if (!match) return c.notFound();
  const [, gameId, buildId, rawFile] = match;
  let file: string;
  try {
    const parts = rawFile!.split('/').map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/u.test(part) || part.includes('\0')))
      return c.notFound();
    file = parts.map(encodeURIComponent).join('/');
  } catch {
    return c.notFound();
  }
  const token = await authorizedGrant(c.get('deps'), c.get('principal'), gameId!, buildId!, c.req.raw.headers);
  if (!token) return c.notFound();
  const secret = c.get('deps').config.artifactProofSecret;
  if (!secret) return c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store' });
  const target = new URL(`/h/${gameId}/${buildId}/${file}`, c.get('deps').config.gamesOrigin);
  if (file === 'index.html') {
    if (c.req.query('frameObserver') === '2') target.searchParams.set('frameObserver', '2');
    if (c.req.query('entryAudio') === 'hold') target.searchParams.set('entryAudio', 'hold');
  }
  const headers = new Headers({
    'x-ogm-artifact-proof': createArtifactProof(secret, c.req.method, target.pathname + target.search),
  });
  const range = c.req.header('range');
  if (range) headers.set('range', range);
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
    return c.text('Asset unavailable', 502, { 'Cache-Control': 'no-store' });
  } finally {
    clearTimeout(timer);
  }
  if (![200, 206, 416].includes(response.status)) {
    await response.body?.cancel();
    return response.status === 503
      ? c.text('Asset unavailable', 503, { 'Cache-Control': 'no-store', 'Retry-After': '1' })
      : c.notFound();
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
  for (const name of ['content-range', 'accept-ranges']) {
    const value = response.headers.get(name);
    if (value) output.set(name, value);
  }
  return new Response(response.body, { status: response.status, headers: output });
}
