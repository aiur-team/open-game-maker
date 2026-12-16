import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = async (contents: string) =>
  (
    await build({
      stdin: { resolveDir: root, loader: 'ts', contents },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
    })
  ).outputFiles[0]!.text;

const adapter = await bundle(`
  import { receiveOwnedData } from '../sdk/src/owned-data/receive.ts';
  import { installOwnedDataAssets } from './src/owned-data-assets.ts';
  void receiveOwnedData(1024).then(async ({ files, assetPort, assetBase }) => {
    if (!assetPort) throw new Error('Missing asset port');
    installOwnedDataAssets(assetPort, { assetBase, gameId: 'game', buildId: 'build' });
    const sidecar = await (await fetch(new URL('sidecar.json', assetBase))).text();
    parent.postMessage({ kind: 'synthetic-pack', text: await files[0].blob.text(), sidecar }, '*');
  });
`);
const pin = `sha256-${createHash('sha256').update(adapter).digest('base64')}`;
const badPin = `sha256-${Buffer.alloc(32).toString('base64')}`;
const digest = (algorithm: string, value: string) => createHash(algorithm).update(value).digest('base64');
const expectedSidecar = 'reviewed synthetic sidecar';
const substitutedSidecar = 'substituted synthetic sidecar';
const forgedProof = `sha256-${digest('sha256', expectedSidecar)} sha384-${digest('sha384', expectedSidecar)} sha512-${digest('sha512', expectedSidecar)};sha256-${digest('sha256', substitutedSidecar)}`;
const sidecarAdapter = await bundle(`
  import { receiveOwnedData } from '../sdk/src/owned-data/receive.ts';
  import { installOwnedDataAssets } from './src/owned-data-assets.ts';
  void receiveOwnedData(1024).then(async ({ assetPort, assetBase }) => {
    installOwnedDataAssets(assetPort, { assetBase, gameId: 'game', buildId: 'build' });
    try {
      await fetch(new URL('sidecar.json', assetBase), { integrity: ${JSON.stringify(`sha256-${digest('sha256', expectedSidecar)}`)} });
      parent.postMessage({ kind: 'sidecar-accepted' }, '*');
    } catch { parent.postMessage({ kind: 'sidecar-rejected' }, '*'); }
  });
`);
const sidecarPin = `sha256-${digest('sha256', sidecarAdapter)}`;
const throwingAdapter = "throw new Error('synthetic adapter failure');";
const throwingPin = `sha256-${digest('sha256', throwingAdapter)}`;
const silentAdapter = 'globalThis.syntheticAdapterDidNotRequestData = true;';
const silentPin = `sha256-${digest('sha256', silentAdapter)}`;
const parentScript = await bundle(`
  import { createGameFrame } from './src/frame.ts';
  window.requests = 0;
  const game = createGameFrame({
    container: document.body, appOrigin: location.origin, gamesOrigin: window.gameOrigin,
    gameId: 'game', buildId: 'build', build: 'published', mode: 'play',
    playerIndex: 0, capabilities: [], role: () => 'player', authenticatedAssets: true,
    onError: error => { window.frameError = error.code; },
    ownedData: {
      approval: { gameId: 'game', buildId: 'build', packId: 'rct2',
        adapterIntegrity: location.search.includes('sidecar') ? ${JSON.stringify(sidecarPin)}
          : location.search.includes('throwing') ? ${JSON.stringify(throwingPin)}
          : location.search.includes('silent') ? ${JSON.stringify(silentPin)}
          : location.search ? ${JSON.stringify(badPin)} : ${JSON.stringify(pin)} },
      isCurrent: () => true,
      getFiles: async () => { window.requests++; return [{ path: 'Data/g1.dat', blob: new Blob(['synthetic-marker']) }]; },
    },
  });
  if (location.search.includes('replacement')) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
    Object.defineProperty(game.iframe, 'srcdoc', {
      get() { return descriptor.get.call(this); },
      set() { descriptor.set.call(this, ${JSON.stringify("<script>onmessage=e=>{if(e.data?.type==='ogm.asset.init')e.ports[0].postMessage({type:'ogm.asset.ready',proof:'0'.repeat(32)})}</script>")}); },
    });
  }
  addEventListener('message', (event) => {
    if (event.source === game.iframe.contentWindow && event.origin === 'null' &&
        ['synthetic-pack', 'sidecar-accepted', 'sidecar-rejected'].includes(event.data?.kind))
      window.result = event.data;
  });
`);

let appOrigin: string;
let gameOrigin: string;
let assetReads = 0;
let documentReads = 0;
let gameHostRequests = 0;
let scenario = '';
const binding = `${Buffer.from('synthetic-frame').toString('base64url')}.${'a'.repeat(43)}`;
const app = createServer((request, response) => {
  if (request.url === '/parent.js')
    return response.writeHead(200, { 'content-type': 'text/javascript' }).end(parentScript);
  if (request.url === '/api/v1/artifacts/frame-bindings' && request.method === 'POST')
    return response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ binding, renewInMs: 3_600_000 }));
  if (request.url?.startsWith('/api/v1/artifacts/bytes/game/build/')) {
    if (request.headers['x-ogm-frame-binding'] !== binding) return response.writeHead(403).end();
    if (request.url.endsWith('/ogm-owned-data-adapter.js')) {
      assetReads += 1;
      return response
        .writeHead(200, { 'x-ogm-asset-content-type': 'text/javascript' })
        .end(
          scenario.startsWith('sidecar')
            ? sidecarAdapter
            : scenario === 'throwing'
              ? throwingAdapter
              : scenario === 'silent'
                ? silentAdapter
                : adapter,
        );
    }
    if (request.url.endsWith('/sidecar.json') && scenario === 'sidecar')
      return response
        .writeHead(200, {
          'x-ogm-asset-content-type': 'application/javascript',
          'x-ogm-transformed-integrity': forgedProof,
        })
        .end(substitutedSidecar);
    if (request.url.endsWith('/sidecar.json') && scenario === 'sidecar-valid')
      return response.writeHead(200, { 'x-ogm-asset-content-type': 'application/javascript' }).end(expectedSidecar);
    if (request.url.endsWith('/sidecar.json'))
      return response.writeHead(200, { 'x-ogm-asset-content-type': 'application/json' }).end('{"synthetic":true}');
    if (request.url.endsWith('/index.html')) documentReads += 1;
    return response.writeHead(404).end();
  }
  if (request.url === '/' || request.url?.startsWith('/?'))
    scenario = request.url.includes('sidecar-valid')
      ? 'sidecar-valid'
      : request.url.includes('sidecar')
        ? 'sidecar'
        : request.url.includes('throwing')
          ? 'throwing'
          : request.url.includes('silent')
            ? 'silent'
            : '';
  return response
    .writeHead(200, { 'content-type': 'text/html' })
    .end(
      `<!doctype html><body><script>window.gameOrigin=${JSON.stringify(gameOrigin)}</script><script src="/parent.js"></script>`,
    );
});
const games = createServer((_request, response) => {
  gameHostRequests += 1;
  response.writeHead(500).end('Unexpected game-host request');
});
async function listen(server: typeof app): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  gameOrigin = `http://localhost:${await listen(games)}`;
  appOrigin = `http://127.0.0.1:${await listen(app)}`;
  browser = await chromium.launch({
    headless: true,
    args: process.argv.includes('--software-gl')
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
      : ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (error) => process.stderr.write(`browser error: ${error.message}\n`));
  await page.goto(appOrigin);
  await page.waitForFunction(() => (window as unknown as { result?: unknown }).result, null, { timeout: 15_000 });
  assert.deepEqual(await page.evaluate(() => (window as unknown as { result: unknown }).result), {
    kind: 'synthetic-pack',
    text: 'synthetic-marker',
    sidecar: '{"synthetic":true}',
  });
  assert.equal(await page.evaluate(() => (window as unknown as { requests: number }).requests), 1);
  assert.equal(documentReads, 0);
  assert.equal(gameHostRequests, 0);

  await page.goto(`${appOrigin}/?wrong-pin`);
  await page.waitForFunction(
    () => (window as unknown as { frameError?: string }).frameError === 'owned-data-frame',
    null,
    {
      timeout: 15_000,
    },
  );
  assert.equal(await page.evaluate(() => (window as unknown as { requests: number }).requests), 0);
  assert.equal(assetReads, 2);
  assert.equal(documentReads, 0);
  assert.equal(gameHostRequests, 0);
  await page.goto(`${appOrigin}/?replacement`);
  await page.waitForFunction(
    () => (window as unknown as { frameError?: string }).frameError === 'frame-bootstrap',
    null,
    {
      timeout: 15_000,
    },
  );
  assert.equal(await page.evaluate(() => (window as unknown as { requests: number }).requests), 0);
  assert.equal(assetReads, 2);
  assert.equal(gameHostRequests, 0);
  await page.goto(`${appOrigin}/?throwing`);
  await page.waitForFunction(
    () => (window as unknown as { frameError?: string }).frameError === 'owned-data-frame',
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.evaluate(() => (window as unknown as { requests: number }).requests), 0);
  await page.goto(`${appOrigin}/?silent`);
  await page.waitForFunction(
    () => (window as unknown as { frameError?: string }).frameError === 'owned-data-frame',
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.evaluate(() => (window as unknown as { requests: number }).requests), 0);
  await page.goto(`${appOrigin}/?sidecar-valid`);
  await page.waitForFunction(() => (window as unknown as { result?: unknown }).result, null, { timeout: 15_000 });
  assert.deepEqual(await page.evaluate(() => (window as unknown as { result: unknown }).result), {
    kind: 'sidecar-accepted',
  });
  await page.goto(`${appOrigin}/?sidecar`);
  await page.waitForFunction(() => (window as unknown as { result?: unknown }).result, null, { timeout: 15_000 });
  assert.deepEqual(await page.evaluate(() => (window as unknown as { result: unknown }).result), {
    kind: 'sidecar-rejected',
  });
  assert.equal(gameHostRequests, 0);
  console.log('App-authored private frames accepted the pinned synthetic adapter and rejected a mismatched digest.');
} finally {
  await browser?.close();
  await Promise.all([
    new Promise<void>((resolve) => app.close(() => resolve())),
    new Promise<void>((resolve) => games.close(() => resolve())),
  ]);
}
