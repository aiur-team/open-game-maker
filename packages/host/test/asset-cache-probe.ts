/**
 * Load-twice and version-bump byte gate (#3009). A real authenticated frame (games-host bootstrap, frame runtime,
 * app-side broker) loads a synthetic game three times in one browser profile: v1, v1 again, then v2 with one changed
 * file. Bytes are counted where they leave the servers, so a browser cache hit counts as zero.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { createApp as createGamesHost } from '../../../services/games-host/src/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const bundle = async (options: Parameters<typeof build>[0]) =>
  (await build({ bundle: true, write: false, format: 'iife', platform: 'browser', ...options })).outputFiles![0]!.text;

const parentScript = await bundle({
  stdin: {
    resolveDir: root,
    loader: 'js',
    contents: `import { createGameFrame } from './src/frame.ts';
const buildId=new URLSearchParams(location.search).get('build');
const game=createGameFrame({container:document.body,gamesOrigin:window.gameOrigin,appOrigin:location.origin,gameId:'game',buildId,authenticatedAssets:true,build:'draft',mode:'play',playerIndex:0,capabilities:[],role:()=>'owner',onError:error=>{window.probeResult={kind:'host-error',message:error.message}}});
window.addEventListener('message', event => {
  if(event.source!==game.iframe.contentWindow || event.origin!=='null' || event.data?.kind!=='loaded') return;
  window.probeResult=event.data;
});`,
  },
});
const runtimeScript = await bundle({
  entryPoints: [new URL('../src/frame-runtime.ts', import.meta.url).pathname],
  globalName: 'OGMFrameRuntime',
});

// Incompressible bytes, so the numbers match what a real game's textures and audio would move.
const shared = randomBytes(300_000);
const sharedPath = `a/${sha(shared)}.bin`;
const common: Record<string, Buffer> = {
  'assets/big-12345678.bin': randomBytes(400_000),
  [sharedPath]: shared,
  // Like the SDK loader: the plan first, then the files it lists.
  'game.js': Buffer.from(
    `fetch('./assets/cache-plan.json').then(() => Promise.all(${JSON.stringify(['assets/big-12345678.bin', `/${sharedPath}`, 'assets/tex-12345678.bin'])}.map(path => fetch(path.startsWith('/') ? path : './' + path).then(r => r.arrayBuffer())))).then(bodies => parent.postMessage({kind:'loaded', sizes: bodies.map(body => body.byteLength)}, '*'));`,
  ),
};
const builds: Record<string, Record<string, Buffer>> = {
  v1: { ...common, 'assets/tex-12345678.bin': randomBytes(100_000) },
  v2: { ...common, 'assets/tex-12345678.bin': randomBytes(100_000) },
};
for (const [buildId, files] of Object.entries(builds)) {
  const entries = Object.entries(files).map(([path, bytes]) =>
    path.startsWith('a/')
      ? { url: `/${path}`, sha256: sha(bytes) }
      : { url: `../${path}`, sourcePath: path, sha256: sha(bytes) },
  );
  files['assets/cache-plan.json'] = Buffer.from(JSON.stringify({ gameId: 'game', buildId, entries }));
  files['index.html'] = Buffer.from('<!doctype html><title>Cache probe</title><script src="./game.js"></script>');
}

/** Bytes sent per request path in the current phase. */
let sent = new Map<string, number>();
const count = (path: string, bytes: number) => sent.set(path, (sent.get(path) ?? 0) + bytes);
const end = (response: ServerResponse, path: string, status: number, headers: Record<string, string>, body = '') => {
  count(path, Buffer.byteLength(body));
  response.writeHead(status, headers).end(body);
};

let gameOrigin = '';
let boundFrame = '';
const app = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://app.invalid').pathname;
  if (path === '/parent.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(parentScript);
  if (path === '/api/v1/artifacts/frame-bindings' && request.method === 'POST') {
    request.resume();
    request.on('end', () => {
      boundFrame = `${Buffer.from(JSON.stringify({ expires: Date.now() + 3_600_000 })).toString('base64url')}.${'a'.repeat(43)}`;
      end(
        response,
        path,
        200,
        { 'content-type': 'application/json' },
        JSON.stringify({ binding: boundFrame, renewInMs: 3_600_000 }),
      );
    });
    return;
  }
  const asset = /^\/api\/v1\/artifacts\/bytes\/game\/(v[12])\/(.+)$/u.exec(path);
  if (asset) {
    const body = builds[asset[1]!]![asset[2]!];
    if (request.headers['x-ogm-artifact-request'] !== '1' || request.headers['x-ogm-frame-binding'] !== boundFrame)
      return end(response, path, 404, { 'cache-control': 'no-store' });
    if (!body) return end(response, path, 404, { 'cache-control': 'no-store' });
    count(path, body.byteLength);
    // The API's own headers: game files are never kept by the HTTP cache.
    return response
      .writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/octet-stream',
        'content-length': String(body.byteLength),
        'x-ogm-asset-content-type': path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
        'x-ogm-transformed-integrity': 'identity',
      })
      .end(body);
  }
  response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=ok; Path=/; SameSite=Lax' });
  response.end(
    `<!doctype html><body><script>window.gameOrigin=${JSON.stringify(gameOrigin)}</script><script src="/parent.js"></script>`,
  );
});
let gamesHost: ReturnType<typeof createGamesHost>;
const games = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(key, value);
    const method = request.method ?? 'GET';
    void gamesHost
      .request(
        new Request(gameOrigin + request.url, {
          method,
          headers,
          ...(method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
        }),
      )
      .then(async (result) => {
        const body = Buffer.from(await result.arrayBuffer());
        count(new URL(request.url ?? '/', gameOrigin).pathname, body.byteLength);
        result.headers.forEach((value, key) => response.setHeader(key, value));
        response.writeHead(result.status).end(body);
      });
  });
});
const listen = async (server: typeof app) => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
};

try {
  gameOrigin = `http://localhost:${await listen(games)}`;
  const appOrigin = `http://127.0.0.1:${await listen(app)}`;
  gamesHost = createGamesHost({
    appOrigin,
    gamesOrigin: gameOrigin,
    root: '/unused',
    workerScript: '/unused',
    version: 'test',
    frameRuntimeSource: runtimeScript,
  });
  const engine = process.argv.includes('--webkit') ? webkit : chromium;
  // A device keeps one profile. Playwright's ephemeral WebKit context drops Cache Storage on every navigation.
  const profile = await mkdtemp(join(tmpdir(), 'ogm-asset-cache-'));
  const browser = await engine.launchPersistentContext(profile, {
    headless: true,
    ...(engine === chromium ? { args: ['--disable-gpu'] } : {}),
  });
  try {
    const page = browser.pages()[0] ?? (await browser.newPage());
    page.on('pageerror', (error) => process.stderr.write(`browser error: ${error.message}\n`));
    const phase = async (label: string, open: () => Promise<unknown>) => {
      sent = new Map();
      await page.evaluate(() => ((window as { probeResult?: unknown }).probeResult = undefined)).catch(() => undefined);
      await open();
      await page.waitForFunction(() => (window as { probeResult?: unknown }).probeResult, null, { timeout: 30_000 });
      const result = await page.evaluate(() => (window as { probeResult?: unknown }).probeResult);
      if (JSON.stringify(result) !== JSON.stringify({ kind: 'loaded', sizes: [400_000, 300_000, 100_000] }))
        throw new Error(`${label}: ${JSON.stringify(result)}`);
      // Background stores finish after the frame has its bytes.
      await page.waitForTimeout(300);
      return {
        label,
        bytes: [...sent.values()].reduce((sum, bytes) => sum + bytes, 0),
        byPath: Object.fromEntries(sent),
      };
    };
    const first = await phase('first load', () => page.goto(`${appOrigin}/?build=v1`));
    const second = await phase('second load', () => page.reload());
    const bump = await phase('version bump', () => page.goto(`${appOrigin}/?build=v2`));
    const table = [first, second, bump].map(({ label, bytes }) => ({ label, bytes }));
    console.log(`${engine.name()}: ${JSON.stringify(table)}`);
    const failures: string[] = [];
    if (second.bytes > first.bytes * 0.05)
      failures.push(
        `second load moved ${second.bytes} bytes, more than 5% of the first load's ${first.bytes}: ${JSON.stringify(second.byPath)}`,
      );
    // #3356: the plan is kept per build too, so a reload no longer downloads it for every frame.
    if (second.byPath['/api/v1/artifacts/bytes/game/v1/assets/cache-plan.json'])
      failures.push('second load downloaded the cache plan again');
    const unchanged = Object.entries(bump.byPath).filter(
      ([path, bytes]) =>
        bytes > 0 && Object.keys(common).some((file) => path === `/api/v1/artifacts/bytes/game/v2/${file}`),
    );
    if (unchanged.length) failures.push(`version bump downloaded unchanged files again: ${JSON.stringify(unchanged)}`);
    if (!bump.byPath['/api/v1/artifacts/bytes/game/v2/assets/tex-12345678.bin'])
      failures.push('version bump did not fetch the changed file');
    if (failures.length) throw new Error(`${engine.name()}: ${failures.join('; ')}`);
  } finally {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  }
} finally {
  app.close();
  games.close();
}
