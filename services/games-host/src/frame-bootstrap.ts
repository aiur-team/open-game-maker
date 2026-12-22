import { createHash } from 'node:crypto';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { Hono } from 'hono';
import { isServableId } from './layout.js';

export function frameRoutes(app: Hono, appOrigin: string, runtimeSource = '', gamesOrigin?: string): void {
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
  app.get('/frame-runtime/:file', (context) =>
    frameRuntimeResponse(
      runtimeSource,
      new URL(context.req.url).pathname,
      context.req.header('if-none-match'),
      context.req.header('accept-encoding'),
    ),
  );
}

let runtimeFile: { source: string; path: string; integrity: string } | undefined;
/** The runtime as its own immutable file: a repeat load reuses it from the HTTP cache instead of 1.2 MB inline (#3009). */
export function frameRuntimeFile(source: string): { path: string; integrity: string } {
  if (runtimeFile?.source !== source) {
    const digest = createHash('sha256').update(source).digest();
    runtimeFile = {
      source,
      path: `/frame-runtime/${digest.toString('hex')}.js`,
      integrity: `sha256-${digest.toString('base64')}`,
    };
  }
  return runtimeFile;
}

let packedRuntime: { source: string; bodies: Map<string, Uint8Array<ArrayBuffer>> } | undefined;
/** The runtime is one file for every game, so each encoding is packed once per process. */
function packRuntime(source: string, acceptEncoding = ''): { encoding: string; body: Uint8Array<ArrayBuffer> } | null {
  const encoding = ['br', 'gzip'].find((name) =>
    acceptEncoding.split(',').some((item) => item.trim().toLowerCase() === name),
  );
  if (!encoding) return null;
  if (packedRuntime?.source !== source) packedRuntime = { source, bodies: new Map() };
  let body = packedRuntime.bodies.get(encoding);
  if (!body) {
    const bytes = Buffer.from(source);
    body = new Uint8Array(
      encoding === 'br'
        ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
        : gzipSync(bytes, { level: 9 }),
    );
    packedRuntime.bodies.set(encoding, body);
  }
  return { encoding, body };
}

/** Browsers reuse it without asking; the QA checks ask every time, and a 304 saves them the body (#3033). */
export function frameRuntimeResponse(
  source: string,
  path: string,
  ifNoneMatch?: string,
  acceptEncoding?: string,
): Response {
  if (!source.trim() || path !== frameRuntimeFile(source).path)
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const etag = `"${path.slice('/frame-runtime/'.length, -'.js'.length)}"`;
  const unchanged = ifNoneMatch === etag;
  const packed = unchanged ? null : packRuntime(source, acceptEncoding);
  return new Response(unchanged ? null : (packed?.body ?? source), {
    status: unchanged ? 304 : 200,
    headers: {
      ETag: etag,
      Vary: 'Accept-Encoding',
      ...(packed ? { 'Content-Encoding': packed.encoding } : {}),
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const MAX_BODY_BYTES = 128;
const BODY_TIMEOUT_MS = 5_000;
const MAX_RUNTIME_BYTES = 4 * 1024 * 1024;
/** Past this the app is not answering; the frame loads the runtime itself. */
const APP_RUNTIME_TIMEOUT_MS = 20_000;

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

/** The runtime as its own file, or inline where the games host has no public origin to name it by. */
function runtimeTag(source: string, url: string | undefined, integrity: string | undefined): string {
  if (url)
    return `<script id="ogm-frame-runtime" src="${url}" integrity="${integrity}" crossorigin="anonymous"></script>`;
  return `<script>(() => {
  document.currentScript.remove();
  const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(source, 'utf8').toString('base64'))}), char => char.charCodeAt(0));
  const script = document.createElement('script');
  script.textContent = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  document.head.append(script);
  script.remove();
})();</script>`;
}

/** The frame's side of the kept runtime: ask the app, check the hash, run it; load the file here if that fails. */
function appRuntimeScript(url: string, file: { path: string; integrity: string }): string {
  return `  const started = new Promise((resolve, reject) => {
    let settled = false;
    const load = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', receive);
      const script = document.createElement('script');
      script.integrity = ${JSON.stringify(file.integrity)};
      script.crossOrigin = 'anonymous';
      script.onload = () => { script.remove(); resolve(takeStart()); };
      script.onerror = reject;
      script.src = ${JSON.stringify(url)};
      document.head.append(script);
    };
    const receive = async (event) => {
      if (settled || !event.isTrusted || event.source !== window.parent || event.origin !== origin ||
          event.data?.type !== 'ogm.frame.runtime') return;
      try {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', event.data.body));
        if (settled) return;
        if ('sha256-' + btoa(String.fromCharCode(...digest)) !== ${JSON.stringify(file.integrity)}) return load();
        const script = document.createElement('script');
        script.textContent = new TextDecoder('utf-8', { fatal: true }).decode(event.data.body);
        settled = true;
        window.removeEventListener('message', receive);
        document.head.append(script);
        script.remove();
        resolve(takeStart());
      } catch { load(); }
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'ogm.frame.runtime', path: ${JSON.stringify(file.path)}, proof }, origin);
    setTimeout(load, ${APP_RUNTIME_TIMEOUT_MS});
  });
  const whenStarted = (run) => started.then(run);`;
}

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
  /*
   * An opaque frame has no HTTP cache of its own: Chromium downloaded this file again on every open. An app that says so
   * hands the frame its kept copy, checked here against the same hash; the frame loads the file itself if it doesn't.
   */
  const fromApp = external !== undefined && new URL(request.url).searchParams.get('appRuntime') === '1';
  const script = `(() => {
  document.currentScript.remove();${external && !fromApp ? "\n  document.getElementById('ogm-frame-runtime').remove();" : ''}
  const takeStart = () => {
    const runtime = globalThis.OGMFrameRuntime;
    globalThis.OGMFrameRuntime = undefined;
    if (globalThis.OGMFrameRuntime !== undefined) return;
    Reflect.deleteProperty(globalThis, 'OGMFrameRuntime');
    if (runtime && typeof runtime.startFrameRuntime === 'function') return runtime.startFrameRuntime;
  };
  const proof = ${JSON.stringify(proof)};
  const origin = ${JSON.stringify(origin)};
${fromApp ? appRuntimeScript(runtimeUrl!, external) : '  const start = takeStart();\n  if (!start) return;\n  const whenStarted = (run) => run(start);'}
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
          Promise.resolve(whenStarted((start) => {
            if (!live) return;
            if (!start) return close();
            return start({ port, gameId: ${JSON.stringify(gameId)}, buildId: ${JSON.stringify(buildId)},
              rootUrl: new URL('.', location.href).href, nonce: 'unused', appOrigin: origin });
          })).catch(close);
        } catch { close(); }
      });
    } catch { close(); }
  }
  window.addEventListener('message', initialize);
})();`;
  return new Response(
    `<!doctype html><meta charset="utf-8">${
      fromApp ? '' : runtimeTag(runtimeSource, runtimeUrl, external?.integrity)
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
