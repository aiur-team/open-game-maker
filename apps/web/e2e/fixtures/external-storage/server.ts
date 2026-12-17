import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { installUsers, makeDeps, type TestUser } from '../../../../../services/api/test/helpers.js';
import { createApp as createApi } from '../../../../../services/api/src/app/app.js';
import saveRoutes, { prefix as savePrefix } from '../../../../../services/api/src/saves/routes.js';
import { createApp as createGamesHost } from '../../../../../services/games-host/src/server.js';

const buildId = 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV';
export const testGames = [
  { gameId: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV', branchId: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV', buildId },
  { gameId: 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ', branchId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', buildId },
] as const;
export const testUsers = ['u_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ'] as const;

async function listen() {
  let handle: (request: Request) => Response | Promise<Response> = () =>
    new Response('Fixture not ready', { status: 503 });
  const server = createServer(async (request, response) => {
    try {
      const headers = new Headers();
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headers.append(request.rawHeaders[index]!, request.rawHeaders[index + 1]!);
      }
      const method = request.method ?? 'GET';
      const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(request);
      const init = { method, headers, ...(body ? { body, duplex: 'half' } : {}) } as RequestInit;
      const result = await handle(new Request(new URL(request.url ?? '/', origin), init));
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) Readable.fromWeb(result.body).pipe(response);
      else response.end();
    } catch (error) {
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback fixture port');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    attach(handler: typeof handle) {
      handle = handler;
    },
    close() {
      server.closeAllConnections();
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const gameHtml =
  '<!doctype html><meta charset="utf-8"><title>Imported storage fixture</title><output></output><script type="module" src="./game.js"></script>';

async function writeBuild(directory: string, script: Uint8Array) {
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, '.complete'), ''),
    writeFile(join(directory, 'index.html'), gameHtml),
    writeFile(join(directory, 'game.js'), script),
  ]);
}

async function script(name: string) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(`./${name}.ts`, import.meta.url))],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return result.outputFiles[0]!.contents;
}

export async function startExternalStorageFixture() {
  const root = await mkdtemp(join(tmpdir(), 'ogm-external-storage-e2e-'));
  const appServer = await listen();
  const gameServer = await listen();
  async function close() {
    await Promise.all([appServer.close(), gameServer.close()]);
    await rm(root, { recursive: true, force: true });
  }
  try {
    const [gameScript, hostScript] = await Promise.all([script('game'), script('host')]);
    const draftGrant = randomBytes(32).toString('base64url');
    const preview = `pv-${randomUUID()}`;
    const previewBuild = `preview-${randomUUID()}`;
    const live = `pv-${randomUUID()}`;
    const liveName = `lv-${randomUUID()}`;
    const liveVersion = randomUUID();
    const liveRoot = join(root, 'live-workspace');
    const grantRoot = join(root, 'workspace-grants');
    const grantFile = join(grantRoot, 'records', 'grant.json');
    const grantId = randomUUID();
    const grant = JSON.stringify({ grant: grantId });
    const secret = randomBytes(32);
    const previewRoot = join(root, '.previews', testGames[0].gameId);
    const liveGrants = join(root, '.live', testGames[0].gameId);
    await Promise.all([
      ...testGames.map(({ gameId }) => writeBuild(join(root, gameId, buildId), gameScript)),
      writeBuild(join(previewRoot, '.builds', previewBuild), gameScript),
      writeBuild(join(liveRoot, 'versions', liveVersion), gameScript),
      mkdir(join(grantRoot, 'records'), { recursive: true }),
      mkdir(liveGrants, { recursive: true }),
    ]);
    const expiresAt = new Date(Date.now() + 300_000).toISOString();
    await Promise.all([
      writeFile(grantFile, grant),
      writeFile(join(grantRoot, 'secret'), secret),
      writeFile(
        join(previewRoot, '1.json'),
        JSON.stringify({
          gameId: testGames[0].gameId,
          accessId: preview,
          accessExpiresAt: expiresAt,
          buildId: previewBuild,
          answered: false,
        }),
      ),
      writeFile(
        join(liveGrants, `${liveName}.json`),
        JSON.stringify({
          gameId: testGames[0].gameId,
          accessId: liveName,
          root: liveRoot,
          version: liveVersion,
          grantPath: grantFile,
          grantId,
          grantHash: digest(grant),
          secretHash: digest(secret),
          expiresAt,
          manifest: { 'index.html': digest(gameHtml), 'game.js': digest(gameScript) },
        }),
      ),
    ]);
    const gamesHost = createGamesHost({
      root,
      appOrigin: appServer.origin,
      gamesOrigin: gameServer.origin,
      version: 'test',
      workerScript: '',
      authorize: async (access) =>
        access.grant === draftGrant &&
        access.buildId === buildId &&
        testGames.some(({ gameId }) => gameId === access.gameId),
      resolvePreview: async (gameId, accessId) => {
        if (gameId !== testGames[0].gameId) return null;
        if (accessId === live) return liveName;
        return accessId === preview ? preview : null;
      },
    });
    gameServer.attach((request) => gamesHost.fetch(request));

    const deps = makeDeps();
    deps.config.appOrigin = appServer.origin;
    deps.config.publicOrigin = appServer.origin;
    deps.config.gamesOrigin = gameServer.origin;
    installUsers(
      deps,
      testUsers.map((userId, index): TestUser => ({
        kind: 'user',
        userId,
        email: `fixture-${index}@example.test`,
        platformRole: 'none',
        capability: 'player',
      })),
    );
    const seedGame = deps.sqlite.prepare(
      "INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES (?, ?, ?, 'listed', 'private', ?)",
    );
    for (const [index, { gameId }] of testGames.entries()) {
      seedGame.run(gameId, testUsers[0], `Imported Storage Fixture ${index}`, new Date().toISOString());
    }
    const api = createApi(deps);
    api.route(savePrefix, saveRoutes);
    appServer.attach((request) => {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/host.js')
        return new Response(new Uint8Array(hostScript), { headers: { 'content-type': 'text/javascript' } });
      if (pathname === '/')
        return new Response('<!doctype html><main></main><script type="module" src="/host.js"></script>', {
          headers: { 'content-type': 'text/html' },
        });
      return api.fetch(request);
    });
    return {
      appOrigin: appServer.origin,
      gamesOrigin: gameServer.origin,
      draftGrant,
      preview,
      live,
      liveVersion,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
