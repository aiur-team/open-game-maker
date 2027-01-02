import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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
import { startLocalGamesWorker } from '../../../../services/games-cdn/test/local-worker';
import { createPreviewServer } from '../../tools/preview-server.mjs';
import { startRailwayImages } from './railway-images';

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
// The games Worker's address, on the app's own site (#3324).
const gamesCdnHost = 'games.ogm.test';
const fixture = fileURLToPath(new URL('../fixtures/bridge-game/', import.meta.url));
const webRoot = fileURLToPath(new URL('../../', import.meta.url));
/** A built game to run instead of the fixture. Its files are paid ones: they stay on this machine. */
// eslint-disable-next-line no-restricted-properties
export const REAL_GAME = process.env.OGM_GAMES_WORKER_BUILD;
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
    `subjectAltName=${[appHost, apiHost, tailnetHost, defaultGamesHost, assetHost, gamesCdnHost, tunnelHost, stagingGamesHost].map((host) => `DNS:${host}`).join(',')}`,
  ]);
  return { key: await readFile(key), cert: await readFile(cert) };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

/**
 * What the edge served, in order, with its size on the way. A path has no query, because tokens ride there. The local
 * Workers runtime compresses the types Cloudflare does.
 */
type Served = { host: string; method: string; path: string; status: number; bytes: number; encoding?: string };

function forward(
  input: IncomingMessage,
  output: ServerResponse,
  upstream: string,
  host: string | boolean,
  served: Served[],
): void {
  const target = new URL(upstream);
  const headers = { ...input.headers, host: typeof host === 'string' ? host : host ? input.headers.host : target.host };
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  // The local Workers runtime speaks TLS with a throwaway certificate.
  const options = { method: input.method, path: input.url, headers, rejectUnauthorized: false };
  const stream = send(target, options, (response) => {
    const entry: Served = {
      host: (input.headers.host ?? '').split(':')[0]!,
      method: input.method ?? '',
      path: (input.url ?? '').split('?')[0]!,
      status: response.statusCode ?? 502,
      bytes: 0,
      encoding: response.headers['content-encoding'],
    };
    served.push(entry);
    response.on('data', (chunk: Buffer) => (entry.bytes += chunk.length));
    output.writeHead(entry.status, response.headers);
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
  // One answer to a key, for the check that plays a deployed game (tools/check-game.mjs). It goes into the game's own
  // module: the frame drops a script beside it.
  const index = await readFile(join(path, 'index.html'), 'utf8');
  const answer = "addEventListener('keydown', () => (document.getElementById('canvas').style.background = '#7a2f1d'));";
  await writeFile(
    join(path, 'index.html'),
    index.replace('<script type="module">', `<script type="module">\n${answer}\n`),
  );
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
  served: Served[],
): void {
  const host = (input.headers.host ?? '').split(':')[0]!;
  const url = input.url ?? '';
  const target = upstreams.get(host);
  if (!target || (host === appHost && !appWorker && /^\/(api|auth|blobs)(\/|$)/u.test(url))) {
    output.writeHead(404).end();
    return;
  }
  forward(input, output, target, host !== appHost || appWorker, served);
}

/** Chromium reaches the games alias through the test edge. Node's API reads the same files on loopback. */
function interceptFetch(upstreams: Map<string, string>, gamesOrigin: string, appWorker: boolean): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const upstream = upstreams.get(new URL(gamesOrigin).hostname);
    if (input instanceof URL && input.origin === gamesOrigin && upstream) {
      return originalFetch(new URL(input.pathname + input.search, upstream), init);
    }
    const url = input instanceof Request ? input.url : String(input);
    if (appWorker && url.startsWith('https://oauth2.googleapis.com/token')) {
      return Promise.resolve(googleToken('player@example.test'));
    }
    return originalFetch(input, init);
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

/** Upload the game to `store` as publish does, and start the games Worker over it (#3324). */
async function startGamesWorker(
  system: Awaited<ReturnType<typeof startBrowserSystem>>,
  store: string,
  appOrigins: string,
) {
  const secret = 'local-test-play-token-secret-0123456789';
  await system.uploadBuild(store, secret);
  const objects = await Promise.all(
    (await readdir(store)).map(async (key) => [key, await readFile(join(store, key))] as const),
  );
  return startLocalGamesWorker({ objects, secret, appOrigins });
}

type System = Awaited<ReturnType<typeof startBrowserSystem>>;
/** `replace` puts a newer version out. */
type PublishedGame = Awaited<ReturnType<System['seedEditor']>> & { replace: ReturnType<System['publishListed']> };

/**
 * Put the API's production role behind the app, as a switch to Railway would: this checkout's code, or with `images` the
 * Railway images on a copy of the data. Returns the way back.
 */
async function toProduction(
  system: System,
  upstreams: Map<string, string>,
  assets: string,
  appOrigin: string,
  images = false,
) {
  const api = images
    ? await startRailwayImages(system.saveDatabase, {
        // As in a rehearsal: this app is not the public one, but a test address that the API allows.
        OGM_PREVIEW_ORIGINS: appOrigin,
        OGM_GAMES_ORIGIN: appOrigin.replace(appHost, gamesCdnHost),
        ...system.playerSecrets(),
      })
    : await system.serveProduction();
  const worker = await startLocalWorker({ assets, apiOrigin: api.origin });
  const before = upstreams.get(appHost)!;
  upstreams.set(appHost, worker.origin);
  return async () => {
    upstreams.set(appHost, before);
    await worker.close();
    await api.close();
  };
}

/** `appWorker`: the public app from its Cloudflare Worker (services/app-worker) in the local Workers runtime, with /api
 * and /auth on its own host and every byte on the asset origin (#3305, #3644), and with a stand-in for Google.
 * `tunnel` serves the preview proxy on the tunnel hostname beside the tailnet origin, and the games host on the staging
 * hostname. No Cloudflare Access sits in front: OGM sign-in and per-game play access are the gate (#3315). */
export async function startDirectOriginSystem(usePreviewProxy = false, appWorker = false, tunnel = false) {
  const [previewHost, gamesHost] = tunnel ? [tunnelHost, stagingGamesHost] : [tailnetHost, defaultGamesHost];
  const directory = await mkdtemp(join(tmpdir(), 'ogm-direct-origin-'));
  let edge: Server | undefined;
  let staticApp: Awaited<ReturnType<typeof startApp>> | undefined;
  let gamesWorker: Awaited<ReturnType<typeof startLocalGamesWorker>> | undefined;
  let game: PublishedGame | undefined;
  let system: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  let restoreFetch: (() => void) | undefined;
  const upstreams = new Map<string, string>();
  const served: Served[] = [];
  const close = async () => {
    try {
      if (edge) await stop(edge);
      await staticApp?.close();
      await gamesWorker?.close();
      await system?.close();
    } finally {
      restoreFetch?.();
      await rm(directory, { force: true, recursive: true });
    }
  };
  try {
    edge = createServer(await tlsOptions(directory), (input, output) =>
      routeEdge(input, output, upstreams, appWorker, served),
    );
    const port = await listen(edge);
    const publicAppOrigin = `https://${appHost}:${port}`;
    const previewOrigin = `https://${previewHost}:${port}`;
    const appOrigin = usePreviewProxy ? previewOrigin : publicAppOrigin;
    const apiOrigin = `https://${apiHost}:${port}`;
    const gamesOrigin = `https://${gamesHost}:${port}`;
    const assetOrigin = `https://${assetHost}:${port}`;
    const gamesCdnOrigin = `https://${gamesCdnHost}:${port}`;
    const outDir = join(directory, 'dist');
    await build({
      root: webRoot,
      logLevel: 'error',
      build: { outDir, sourcemap: false, minify: false, reportCompressedSize: false },
      define: {
        'import.meta.env.VITE_API_ORIGIN': JSON.stringify(usePreviewProxy || appWorker ? '' : apiOrigin),
        'import.meta.env.VITE_ASSET_ORIGIN': JSON.stringify(appWorker ? assetOrigin : ''),
        'import.meta.env.VITE_GAMES_ORIGIN': JSON.stringify(gamesOrigin),
        'import.meta.env.VITE_GAMES_CDN_ORIGIN': JSON.stringify(appWorker ? gamesCdnOrigin : ''),
        'import.meta.env.VITE_WEB_PREVIEW': JSON.stringify(usePreviewProxy ? '1' : '0'),
      },
    });
    // The API and games host list every preview origin, space-separated: the tailnet one and the tunnel one.
    const previewOrigins = tunnel ? `https://${tailnetHost}:${port} ${previewOrigin}` : previewOrigin;
    system = await startBrowserSystem(
      publicAppOrigin,
      REAL_GAME ?? (await buildFixture(directory)),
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
    for (const host of [apiHost, assetHost]) upstreams.set(host, system.origin);
    restoreFetch = interceptFetch(upstreams, gamesOrigin, appWorker);
    return {
      appOrigin,
      apiOrigin,
      assetOrigin,
      edgePort: port,
      /** Where the app itself answers. For the Worker this is its own address, like an uploaded version's. */
      staticOrigin: staticApp.origin,
      backendOrigin: usePreviewProxy || appWorker ? appOrigin : apiOrigin,
      switchToProductionApi: (images?: boolean) => toProduction(system!, upstreams, outDir, publicAppOrigin, images),
      gamesOrigin,
      system,
      /** The one game of this system; a second call finds it published. */
      async publishGame() {
        if (game) return game;
        system!.seedChat();
        game = { ...(await system!.seedEditor()), replace: system!.publishListed() };
        upstreams.set(gamesHost, game.origin);
        return game;
      },
      served,
      /** Until this upload the games Worker's address answers 404. */
      async uploadGame() {
        gamesWorker ??= await startGamesWorker(system!, join(directory, 'asset-cdn'), publicAppOrigin);
        upstreams.set(gamesCdnHost, gamesWorker.origin);
      },
      /** The games Worker stops answering, or answers again. */
      setGamesWorker: (up: boolean) => upstreams.set(gamesCdnHost, up ? gamesWorker!.origin : 'https://127.0.0.1:1'),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
