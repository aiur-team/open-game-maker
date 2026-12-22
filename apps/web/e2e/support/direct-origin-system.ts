import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer, request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { build, preview } from 'vite';

import { GOOGLE_CLIENT_ID } from '../../../../services/api/test/browser-system-env';
import { startBrowserSystem } from '../../../../services/api/test/browser-system-harness';
import { startLocalWorker } from '../../../../services/app-worker/test/local-worker';
import { createPreviewServer } from '../../tools/preview-server.mjs';

const run = promisify(execFile);
const appHost = 'app.ogm.test';
const apiHost = 'api.ogm.test';
const tailnetHost = 'preview.other.test';
const defaultGamesHost = 'games.other.test';
// The Cloudflare Tunnel hostnames (#3315), subdomains of one domain: the preview and the staging games host.
const tunnelHost = 'preview.tunnel.test';
const stagingGamesHost = 'games-staging.tunnel.test';
// The proxied public app's asset origin sits on another site, as the NUC's API does from the app domain (#3305).
const assetHost = 'assets.other.test';
const fixture = fileURLToPath(new URL('../fixtures/bridge-game/', import.meta.url));
const webRoot = fileURLToPath(new URL('../../', import.meta.url));
/** The commit the Worker's build says it is. */
export const BUILD_SHA = 'c0ffee'.padEnd(40, '0');
const workerPages = fileURLToPath(new URL('../../../../services/app-worker/_redirects', import.meta.url));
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
    `subjectAltName=${[appHost, apiHost, tailnetHost, defaultGamesHost, assetHost, tunnelHost, stagingGamesHost].map((host) => `DNS:${host}`).join(',')}`,
  ]);
  return { key: await readFile(key), cert: await readFile(cert) };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

function forward(input: IncomingMessage, output: ServerResponse, upstream: string, host: string | boolean): void {
  const target = new URL(upstream);
  const headers = { ...input.headers, host: typeof host === 'string' ? host : host ? input.headers.host : target.host };
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  // The local Workers runtime speaks TLS with a throwaway certificate.
  const options = { method: input.method, path: input.url, headers, rejectUnauthorized: false };
  const stream = send(target, options, (response) => {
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
  // One answer to a key, for the check that plays a deployed game (tools/check-game.mjs).
  const index = await readFile(join(path, 'index.html'), 'utf8');
  const answer = "addEventListener('keydown', () => (document.getElementById('canvas').style.background = '#7a2f1d'));";
  await writeFile(join(path, 'index.html'), index.replace('</body>', `<script>${answer}</script></body>`));
  await mkdir(join(path, 'assets'), { recursive: true });
  await mkdir(join(path, 'media'), { recursive: true });
  await writeFile(join(path, 'media', 'thumbnail.png'), pixelPng);
  await cp(new URL('../fixtures/tiny.mp4', import.meta.url), join(path, 'media', 'trailer-landscape.mp4'));
  return path;
}

async function startApp(outDir: string, api: string, usePreviewProxy: boolean, appWorker: boolean) {
  if (appWorker) {
    await copyFile(workerPages, join(outDir, '_redirects'));
    await writeFile(join(outDir, 'ogm-build.json'), JSON.stringify({ sha: BUILD_SHA }));
    return startLocalWorker({ assets: outDir, apiOrigin: api });
  }
  let server: Server;
  if (usePreviewProxy) await listen((server = createPreviewServer({ dir: outDir, api })));
  else
    server = (await preview({ root: webRoot, build: { outDir }, preview: { port: 0, host: '127.0.0.1' } })).httpServer;
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => stop(server) };
}

/** Google's token endpoint. The API reads the profile from the token without checking its signature (auth-google.test). */
function googleToken(email: string): Response {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://accounts.google.com',
    aud: GOOGLE_CLIENT_ID,
    sub: 'google-player',
    iat: now,
    exp: now + 3600,
  };
  const profile = { ...claims, email, email_verified: true, name: 'Test player' };
  const id_token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode(profile)}.`;
  return Response.json({ access_token: 'access', id_token, token_type: 'Bearer', expires_in: 3600 });
}

function routeEdge(
  input: IncomingMessage,
  output: ServerResponse,
  upstreams: Map<string, string>,
  appWorker: boolean,
): void {
  const host = (input.headers.host ?? '').split(':')[0]!;
  const url = input.url ?? '';
  const target = upstreams.get(host);
  if (!target || (host === appHost && !appWorker && /^\/(api|auth|blobs)(\/|$)/u.test(url))) {
    output.writeHead(404).end();
    return;
  }
  forward(input, output, target, host !== appHost || appWorker);
}

/** `appWorker`: the public app from its Cloudflare Worker (services/app-worker) in the local Workers runtime, with /api
 * and /auth on its own host and every byte on the asset origin (#3305, #3644), and with a stand-in for Google.
 * `tunnel` serves the preview proxy on the tunnel hostname beside the tailnet origin, and the games host on the staging
 * hostname. No Cloudflare Access sits in front: OGM sign-in and per-game play access are the gate (#3315). */
export async function startDirectOriginSystem(usePreviewProxy = false, appWorker = false, tunnel = false) {
  const previewHost = tunnel ? tunnelHost : tailnetHost;
  const gamesHost = tunnel ? stagingGamesHost : defaultGamesHost;
  const directory = await mkdtemp(join(tmpdir(), 'ogm-direct-origin-'));
  let edge: Server | undefined;
  let staticApp: Awaited<ReturnType<typeof startApp>> | undefined;
  let production: Awaited<ReturnType<typeof startLocalWorker>> | undefined;
  let system: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  let restoreFetch: (() => void) | undefined;
  const upstreams = new Map<string, string>();
  const close = async () => {
    try {
      if (edge) await stop(edge);
      await staticApp?.close();
      await production?.close();
      await system?.close();
    } finally {
      restoreFetch?.();
      await rm(directory, { force: true, recursive: true });
    }
  };
  try {
    edge = createServer(await tlsOptions(directory), (input, output) => routeEdge(input, output, upstreams, appWorker));
    const port = await listen(edge);
    const publicAppOrigin = `https://${appHost}:${port}`;
    const previewOrigin = `https://${previewHost}:${port}`;
    const appOrigin = usePreviewProxy ? previewOrigin : publicAppOrigin;
    const apiOrigin = `https://${apiHost}:${port}`;
    const gamesOrigin = `https://${gamesHost}:${port}`;
    const assetOrigin = `https://${assetHost}:${port}`;
    const outDir = join(directory, 'dist');
    await build({
      root: webRoot,
      logLevel: 'error',
      build: { outDir, sourcemap: false, minify: false, reportCompressedSize: false },
      define: {
        'import.meta.env.VITE_API_ORIGIN': JSON.stringify(usePreviewProxy || appWorker ? '' : apiOrigin),
        'import.meta.env.VITE_ASSET_ORIGIN': JSON.stringify(appWorker ? assetOrigin : ''),
        'import.meta.env.VITE_GAMES_ORIGIN': JSON.stringify(gamesOrigin),
        'import.meta.env.VITE_WEB_PREVIEW': JSON.stringify(usePreviewProxy ? '1' : '0'),
      },
    });
    // The API and games host list every preview origin, space-separated: the tailnet one and the tunnel one.
    const previewOrigins = tunnel ? `https://${tailnetHost}:${port} ${previewOrigin}` : previewOrigin;
    system = await startBrowserSystem(
      publicAppOrigin,
      await buildFixture(directory),
      gamesOrigin,
      appWorker
        ? { assetOrigin, google: true }
        : {
            origin: apiOrigin,
            cookieDomain: '.ogm.test',
            ...(usePreviewProxy ? { previewOrigin: previewOrigins } : {}),
          },
    );
    staticApp = await startApp(outDir, system.origin, usePreviewProxy, appWorker);
    upstreams.set(new URL(appOrigin).hostname, staticApp.origin);
    upstreams.set(apiHost, system.origin);
    upstreams.set(assetHost, system.origin);
    // Chromium reaches the games alias through the test edge. Node's API reads the same files on loopback.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const upstream = upstreams.get(gamesHost);
      if (input instanceof URL && input.origin === gamesOrigin && upstream) {
        return originalFetch(new URL(input.pathname + input.search, upstream), init);
      }
      const url = input instanceof Request ? input.url : String(input);
      if (appWorker && url.startsWith('https://oauth2.googleapis.com/token')) {
        return Promise.resolve(googleToken('player@example.test'));
      }
      return originalFetch(input, init);
    };
    restoreFetch = () => {
      globalThis.fetch = originalFetch;
    };
    return {
      appOrigin,
      apiOrigin,
      assetOrigin,
      edgePort: port,
      /** Where the app itself answers. For the Worker this is its own address, like an uploaded version's. */
      staticOrigin: staticApp.origin,
      backendOrigin: usePreviewProxy || appWorker ? appOrigin : apiOrigin,
      /** Put the API's production role behind the app, as a switch to Railway would. Returns the way back. */
      async switchToProductionApi() {
        production = await startLocalWorker({ assets: outDir, apiOrigin: await system!.serveProduction() });
        upstreams.set(appHost, production.origin);
        return () => void upstreams.set(appHost, staticApp!.origin);
      },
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
