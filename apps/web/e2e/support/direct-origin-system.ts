import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { build, preview } from 'vite';

import { startBrowserSystem } from '../../../../services/api/test/browser-system-harness';
import { createPreviewServer } from '../../tools/preview-server.mjs';

const run = promisify(execFile);
const appHost = 'app.ogm.test';
const apiHost = 'api.ogm.test';
const tailnetHost = 'preview.other.test';
// The Cloudflare Tunnel hostnames (#3315): the Access-gated preview and the staging games host that bypasses Access.
const tunnelHost = 'preview.tunnel.test';
const stagingGamesHost = 'games-staging.tunnel.test';
const accessCookie = 'CF_Authorization';
const fixture = fileURLToPath(new URL('../fixtures/bridge-game/', import.meta.url));
const webRoot = fileURLToPath(new URL('../../', import.meta.url));
const pixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPofTHjPwAHIAMNWT+8hgAAAABJRU5ErkJggg==',
  'base64',
);

async function tlsOptions(directory: string) {
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'cert.pem');
  await run('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '1',
    '-subj',
    `/CN=${appHost}`,
    '-addext',
    `subjectAltName=${[appHost, apiHost, tailnetHost, 'games.other.test', tunnelHost, stagingGamesHost].map((host) => `DNS:${host}`).join(',')}`,
  ]);
  return { key: await readFile(key), cert: await readFile(cert) };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

function forward(input: IncomingMessage, output: ServerResponse, upstream: string, preserveHost: boolean): void {
  const target = new URL(upstream);
  const headers = { ...input.headers, host: preserveHost ? input.headers.host : target.host };
  const stream = request(target, { method: input.method, path: input.url, headers }, (response) => {
    output.writeHead(response.statusCode ?? 502, response.headers);
    response.pipe(output);
  });
  output.on('close', () => stream.destroy());
  stream.on('error', () => {
    if (!output.headersSent) output.writeHead(502);
    output.end();
  });
  input.pipe(stream);
}

async function stop(server: Server): Promise<void> {
  if (!server.listening) return;
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections();
  await stopped;
}

async function buildFixture(directory: string): Promise<string> {
  const path = join(directory, 'bridge-game');
  await cp(fixture, path, { recursive: true });
  await mkdir(join(path, 'assets'), { recursive: true });
  await mkdir(join(path, 'media'), { recursive: true });
  await writeFile(join(path, 'media', 'thumbnail.png'), pixelPng);
  await cp(new URL('../fixtures/tiny.mp4', import.meta.url), join(path, 'media', 'trailer-landscape.mp4'));
  return path;
}

async function startApp(outDir: string, api: string, usePreviewProxy: boolean): Promise<Server> {
  if (usePreviewProxy) {
    const server = createPreviewServer({ dir: outDir, api });
    await listen(server);
    return server;
  }
  return (await preview({ root: webRoot, build: { outDir }, preview: { port: 0, host: '127.0.0.1' } })).httpServer;
}

/** `tunnel` serves the preview proxy on the tunnel hostname behind a stand-in for Cloudflare Access (no Access cookie,
 * no preview), beside the tailnet origin, and the games host on the staging hostname with Access bypassed. */
export async function startDirectOriginSystem(usePreviewProxy = false, tunnel = false) {
  const previewHost = tunnel ? tunnelHost : tailnetHost;
  const gamesHost = tunnel ? stagingGamesHost : 'games.other.test';
  const directory = await mkdtemp(join(tmpdir(), 'ogm-direct-origin-'));
  let edge: Server | undefined;
  let staticApp: Server | undefined;
  let system: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  let restoreFetch: (() => void) | undefined;
  const upstreams = new Map<string, string>();
  const close = async () => {
    try {
      if (edge) await stop(edge);
      if (staticApp) await stop(staticApp);
      await system?.close();
    } finally {
      restoreFetch?.();
      await rm(directory, { force: true, recursive: true });
    }
  };
  try {
    edge = createServer(await tlsOptions(directory), (input, output) => {
      const host = (input.headers.host ?? '').split(':')[0]!;
      const target = upstreams.get(host);
      if (tunnel && host === tunnelHost && !/(?:^|;\s*)CF_Authorization=/u.test(input.headers.cookie ?? '')) {
        output.writeHead(403, { 'content-type': 'text/plain' }).end('Cloudflare Access: sign in first');
        return;
      }
      if (!target || (host === appHost && /^\/(api|auth|blobs)(\/|$)/u.test(input.url ?? ''))) {
        output.writeHead(404).end();
        return;
      }
      forward(input, output, target, host !== appHost);
    });
    const port = await listen(edge);
    const publicAppOrigin = `https://${appHost}:${port}`;
    const previewOrigin = `https://${previewHost}:${port}`;
    const appOrigin = usePreviewProxy ? previewOrigin : publicAppOrigin;
    const apiOrigin = `https://${apiHost}:${port}`;
    const gamesOrigin = `https://${gamesHost}:${port}`;
    const outDir = join(directory, 'dist');
    await build({
      root: webRoot,
      logLevel: 'error',
      build: { outDir, sourcemap: false, minify: false, reportCompressedSize: false },
      define: {
        'import.meta.env.VITE_API_ORIGIN': JSON.stringify(usePreviewProxy ? '' : apiOrigin),
        'import.meta.env.VITE_GAMES_ORIGIN': JSON.stringify(gamesOrigin),
        'import.meta.env.VITE_WEB_PREVIEW': JSON.stringify(usePreviewProxy ? '1' : '0'),
      },
    });
    // The API and games host list every preview origin, space-separated: the tailnet one and the tunnel one.
    const previewOrigins = tunnel ? `https://${tailnetHost}:${port} ${previewOrigin}` : previewOrigin;
    system = await startBrowserSystem(publicAppOrigin, await buildFixture(directory), gamesOrigin, {
      origin: apiOrigin,
      cookieDomain: '.ogm.test',
      ...(usePreviewProxy ? { previewOrigin: previewOrigins } : {}),
    });
    staticApp = await startApp(outDir, system.origin, usePreviewProxy);
    upstreams.set(new URL(appOrigin).hostname, `http://127.0.0.1:${(staticApp.address() as AddressInfo).port}`);
    upstreams.set(apiHost, system.origin);
    // Chromium reaches the games alias through the test edge. Node's API reads the same files on loopback.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const upstream = upstreams.get(gamesHost);
      if (input instanceof URL && input.origin === gamesOrigin && upstream) {
        return originalFetch(new URL(input.pathname + input.search, upstream), init);
      }
      return originalFetch(input, init);
    };
    restoreFetch = () => {
      globalThis.fetch = originalFetch;
    };
    return {
      accessCookie,
      edgePort: port,
      appOrigin,
      apiOrigin,
      backendOrigin: usePreviewProxy ? appOrigin : apiOrigin,
      gamesOrigin,
      system,
      async publishGame() {
        system!.seedChat();
        const game = await system!.seedEditor();
        system!.publishListed();
        upstreams.set(gamesHost, game.origin);
        return game;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
