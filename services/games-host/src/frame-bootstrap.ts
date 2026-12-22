import { createHash } from 'node:crypto';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';
import type { Hono } from 'hono';
import { preferredEncoding } from './encoding.js';
import { isServableId } from './layout.js';

export function frameRoutes(app: Hono, appOrigin: string, runtimeSource = '', gamesOrigin?: string): void {
  // Compressed now, so that no visitor waits for it.
  frameRuntimeFile(runtimeSource);
  // The POST body binds one frame channel. It does not authorize game or asset bytes.
  app.post('/frame-bootstrap/:gameId/:buildId/index.html', (context) =>
    frameBootstrap(
      context.req.raw,
      appOrigin,
      context.req.param('gameId'),
      context.req.param('buildId'),
      runtimeSource,
      gamesOrigin && new URL(gamesOrigin).origin,
    ),
  );
  app.get('/frame-runtime/:file', (context) => frameRuntimeResponse(runtimeSource, context.req.raw));
}

type Compressed = Buffer<ArrayBuffer>;
let runtimeFile: { source: string; path: string; integrity: string; br: Compressed; gzip: Compressed } | undefined;
/** The runtime as its own immutable file: a repeat load reuses it from the HTTP cache instead of 1.2 MB inline (#3009). */
export function frameRuntimeFile(source: string): NonNullable<typeof runtimeFile> {
  if (runtimeFile?.source !== source) {
    const digest = createHash('sha256').update(source).digest();
    runtimeFile = {
      source,
      path: `/frame-runtime/${digest.toString('hex')}.js`,
      integrity: `sha256-${digest.toString('base64')}`,
      // Quality 11 saves 8 % more, but takes 1.5 s instead of 60 ms.
      br: brotliCompressSync(source, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9 } }),
      gzip: gzipSync(source),
    };
  }
  return runtimeFile;
}

/** Browsers reuse it without asking; the QA checks ask every time, and a 304 saves them the body (#3033). */
export function frameRuntimeResponse(source: string, request: Request): Response {
  const file = frameRuntimeFile(source);
  if (!source.trim() || new URL(request.url).pathname !== file.path)
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const encoding = preferredEncoding(request.headers.get('accept-encoding') ?? undefined);
  const etag = `"${file.path.slice('/frame-runtime/'.length, -'.js'.length)}${encoding ? `-${encoding}` : ''}"`;
  const headers = new Headers({
    ETag: etag,
    Vary: 'Accept-Encoding',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  const body = encoding ? file[encoding] : source;
  headers.set('Content-Length', String(Buffer.byteLength(body)));
  if (encoding) headers.set('Content-Encoding', encoding);
  return new Response(body, { headers });
}

const MAX_BODY_BYTES = 128;
const BODY_TIMEOUT_MS = 5_000;
const MAX_RUNTIME_BYTES = 4 * 1024 * 1024;

function allowedOrigin(value: string | null, configured: string): value is string {
  if (!value || !configured.split(/\s+/u).includes(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

async function readProof(request: Request): Promise<string | null> {
  if (!/^application\/x-www-form-urlencoded(?:\s*;[^\r\n]*)?$/iu.test(request.headers.get('content-type') ?? ''))
    return null;
  if (request.headers.has('content-encoding')) return null;
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_BODY_BYTES)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;
  let timeout: ReturnType<typeof setTimeout>;
  const deadline = new Promise<null>((resolve) => {
    timeout = setTimeout(() => {
      timedOut = true;
      resolve(null);
      void reader.cancel().catch(() => undefined);
    }, BODY_TIMEOUT_MS);
  });
  try {
    while (true) {
      const result = await Promise.race([reader.read(), deadline]);
      if (result === null) return null;
      const { done, value } = result;
      if (done) {
        if (timedOut) return null;
        break;
      }
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const fields = new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const values = fields.getAll('proof');
    if ([...fields.keys()].length !== 1 || values.length !== 1 || !/^[0-9a-f]{32}$/u.test(values[0] ?? '')) return null;
    return values[0]!;
  } catch {
    void reader.cancel().catch(() => undefined);
    return null;
  } finally {
    clearTimeout(timeout!);
    reader.releaseLock();
  }
}

const errorResponse = (status: number) =>
  new Response(status === 403 ? 'Forbidden' : status === 503 ? 'Service Unavailable' : 'Bad Request', {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
      'Content-Type': 'text/plain; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });

/** Public, unprivileged bootstrap: the proof binds a parent-owned port, never an asset request. */
export async function frameBootstrap(
  request: Request,
  appOrigins: string,
  gameId: string,
  buildId: string,
  runtimeSource: string,
  gamesOrigin?: string,
): Promise<Response> {
  if (!isServableId(gameId) || !isServableId(buildId)) return errorResponse(400);
  const origin = request.headers.get('origin');
  if (!allowedOrigin(origin, appOrigins)) return errorResponse(403);
  if (
    typeof runtimeSource !== 'string' ||
    !runtimeSource.trim() ||
    Buffer.byteLength(runtimeSource) > MAX_RUNTIME_BYTES
  )
    return errorResponse(503);
  const proof = await readProof(request);
  if (!proof) return errorResponse(400);
  // An opaque frame cannot match 'self' in WebKit, so the runtime file is named by its full URL and pinned by hash.
  const external = gamesOrigin ? frameRuntimeFile(runtimeSource) : undefined;
  const runtimeUrl = external && `${gamesOrigin}${external.path}`;
  const encodedRuntime = external ? '' : Buffer.from(runtimeSource, 'utf8').toString('base64');
  const runtimeScript = `(() => {
  document.currentScript.remove();
  const bytes = Uint8Array.from(atob(${JSON.stringify(encodedRuntime)}), char => char.charCodeAt(0));
  const script = document.createElement('script');
  script.textContent = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  document.head.append(script);
  script.remove();
})();`;
  const script = `(() => {
  document.currentScript.remove();${external ? "\n  document.getElementById('ogm-frame-runtime').remove();" : ''}
  const runtime = globalThis.OGMFrameRuntime;
  globalThis.OGMFrameRuntime = undefined;
  if (globalThis.OGMFrameRuntime !== undefined) return;
  Reflect.deleteProperty(globalThis, 'OGMFrameRuntime');
  if (!runtime || typeof runtime.startFrameRuntime !== 'function') return;
  const start = runtime.startFrameRuntime;
  const proof = ${JSON.stringify(proof)};
  const origin = ${JSON.stringify(origin)};
  let initialized = false;
  function initialize(event) {
    if (initialized || !event.isTrusted || event.source !== window.parent || event.origin !== origin ||
        event.data?.type !== 'ogm.asset.init' || event.ports.length !== 1) return;
    initialized = true;
    window.removeEventListener('message', initialize);
    const port = event.ports[0];
    const closePort = port.close.bind(port);
    const postMessage = port.postMessage.bind(port);
    let live = true;
    const close = () => { live = false; closePort(); };
    try {
      window.addEventListener('pagehide', (event) => { if (!event.persisted) close(); });
      postMessage({ type: 'ogm.asset.ready', proof });
      queueMicrotask(() => {
        if (!live) return;
        try {
          Promise.resolve(start({ port, gameId: ${JSON.stringify(gameId)}, buildId: ${JSON.stringify(buildId)},
            rootUrl: new URL('.', location.href).href, nonce: 'unused', appOrigin: origin })).catch(close);
        } catch { close(); }
      });
    } catch { close(); }
  }
  window.addEventListener('message', initialize);
})();`;
  return new Response(
    `<!doctype html><meta charset="utf-8">${
      external
        ? `<script id="ogm-frame-runtime" src="${runtimeUrl}" integrity="${external.integrity}" crossorigin="anonymous"></script>`
        : `<script>${runtimeScript}</script>`
    }<script>${script}</script>`,
    {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Security-Policy': [
          "default-src 'none'",
          `script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'${runtimeUrl ? ` ${runtimeUrl}` : ''}`,
          "style-src blob: 'unsafe-inline'",
          'img-src blob: data:',
          'media-src blob:',
          'font-src blob:',
          'worker-src blob:',
          'connect-src blob: data:',
          `frame-ancestors ${origin}`,
          'sandbox allow-scripts allow-pointer-lock',
          "form-action 'none'",
          "base-uri 'none'",
          "object-src 'none'",
        ].join('; '),
        'Content-Type': 'text/html; charset=utf-8',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}
