import { once } from 'node:events';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serve, type ServerType } from '@hono/node-server';
import { expect, test, type Frame, type Page } from '@playwright/test';

import { markComplete } from '../../src/layout.js';
import { createApp } from '../../src/server.js';
import { startTestServer, type TestServer } from './helpers/parent-server.js';

// (module (func (export "answer") (result i32) i32.const 42))
const answerWasm = Buffer.from('AGFzbQEAAAABBQFgAAF/AwIBAAcKAQZhbnN3ZXIAAAoGAQQAQSoL', 'base64');
// (module (import "env" "memory" (memory 1 1 shared))
//   (func (export "answer") i32.const 0 i32.const 42 i32.atomic.store))
const sharedWasm = Buffer.from(
  'AGFzbQEAAAABBAFgAAACEAEDZW52Bm1lbW9yeQIDAQEDAgEABwoBBmFuc3dlcgAACgwBCgBBAEEq/hcCAAs=',
  'base64',
);

let root: string;
let shell: TestServer;
let server: ServerType;
let gamesOrigin: string;

test.beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-wasm-browser-'));
  const build = join(root, 'wasm-fixture', 'b1');
  await cp(new URL('./fixtures/wasm-runtime/', import.meta.url), build, { recursive: true });
  await writeFile(join(build, 'answer.wasm'), answerWasm);
  await writeFile(join(build, 'shared.wasm'), sharedWasm);
  await markComplete(build);

  shell = await startTestServer((request, response) => {
    const isolation =
      request.url === '/isolated'
        ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }
        : undefined;
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...isolation });
    response.end('<!doctype html><button id="exit">Exit to library</button><main></main>');
  });

  server = serve({ fetch: (request) => app.fetch(request), hostname: '127.0.0.1', port: 0 });
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Games host did not bind a TCP port');
  gamesOrigin = `http://127.0.0.1:${address.port}`;
  const app = createApp({
    root,
    appOrigin: shell.origin,
    gamesOrigin,
    version: 'browser-test',
    workerScript: fileURLToPath(new URL('./fixtures/game-cache.js', import.meta.url)),
    authorize: async () => true,
  });
});

test.afterAll(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  await shell?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

for (const route of ['draft', 'published'] as const) {
  test(`${route} worker and WASM isolation conformance`, async ({ page, browserName }) => {
    const expectedOrigin = route === 'draft' ? 'null' : gamesOrigin;

    await test.step('refuses threads in an ordinary shell before downloading WASM', async () => {
      const requestedWasm: string[] = [];
      page.on('request', (request) => {
        if (request.url().endsWith('.wasm')) requestedWasm.push(request.url());
      });
      const frame = await launch(page, route, { threads: true });
      await expect(frame.locator('body')).toHaveAttribute('data-result', 'runtime-unsupported');
      expect(requestedWasm).toEqual([]);
    });

    if (route === 'draft') {
      await test.step('blocks a direct worker URL in an opaque frame', async () => {
        const frame = await launch(page, route, { direct: true });
        await expect(frame.locator('body')).toHaveAttribute('data-result', 'direct-blocked');
      });
    }

    await test.step('compiles single-thread WASM in a blob worker and releases the frame on exit', async () => {
      const frame = await launch(page, route);
      await expect(frame.locator('body')).toHaveAttribute('data-result', 'ready:42');
      await expect(page.locator('main')).toHaveAttribute('data-ready-origin', expectedOrigin);
      await expect.poll(() => page.workers().length).toBe(1);
      await expect.poll(async () => Number(await frame.locator('body').getAttribute('data-tick'))).toBeGreaterThan(1);

      const audioContexts = browserName === 'chromium' ? await watchAudioContexts(page, frame) : undefined;
      await frame.getByRole('button', { name: 'Start test audio' }).click();
      await expect(frame.locator('body')).toHaveAttribute('data-audio', 'running');
      if (audioContexts) await expect.poll(() => audioContexts.size).toBe(1);

      await expectCleanExit(page);
      if (audioContexts) await expect.poll(() => audioContexts.size).toBe(0);
    });

    await test.step('shares WASM memory with the worker in an isolated shell', async () => {
      const frame = await launch(page, route, { threads: true, isolatedShell: true });
      expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
      await expect(frame.locator('body')).toHaveAttribute('data-result', 'ready:42');
      await expect(page.locator('main')).toHaveAttribute('data-ready-origin', expectedOrigin);
      await expect.poll(() => page.workers().length).toBe(1);
      await expectCleanExit(page);
    });
  });
}

async function expectCleanExit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Exit to library' }).click();
  await expect.poll(() => page.frames().length).toBe(1);
  await expect.poll(() => page.workers().length).toBe(0);
}

async function launch(
  page: Page,
  route: 'draft' | 'published',
  { direct = false, threads = false, isolatedShell = false } = {},
): Promise<Frame> {
  await page.goto(`${shell.origin}/${isolatedShell ? 'isolated' : ''}`);
  const draft = route === 'draft';
  const href = new URL(
    draft ? `/d/wasm-fixture/b1/${'a'.repeat(43)}/index.html` : '/g/wasm-fixture/b1/index.html',
    gamesOrigin,
  );
  href.searchParams.set('frameObserver', '2');
  if (threads) href.searchParams.set('wasmThreads', '1');
  if (direct) href.searchParams.set('worker', 'direct');
  await page.evaluate(
    ({ src, draft, threads }) => {
      const frame = document.createElement('iframe');
      frame.sandbox.add('allow-scripts', 'allow-pointer-lock');
      if (!draft) frame.sandbox.add('allow-same-origin');
      frame.allow = "autoplay *; fullscreen 'none'; gamepad *" + (threads ? '; cross-origin-isolated *' : '');
      frame.src = src;
      const mount = document.querySelector('main')!;
      window.addEventListener('message', (event) => {
        if (event.source === frame.contentWindow && event.data?.type === 'ogm.frame.ready.v2')
          mount.dataset.readyOrigin = event.origin;
      });
      mount.append(frame);
      document.querySelector<HTMLButtonElement>('#exit')!.onclick = () => frame.remove();
    },
    { src: href.href, draft, threads },
  );
  await expect.poll(() => page.frames().some((frame) => frame.url() === href.href)).toBe(true);
  return page.frames().find((frame) => frame.url() === href.href)!;
}

async function watchAudioContexts(page: Page, frame: Frame): Promise<ReadonlySet<string>> {
  const session = await page
    .context()
    .newCDPSession(frame)
    .catch((error: unknown) => {
      // An iframe in the main renderer shares the page target. Opaque frames may have their own renderer.
      if (error instanceof Error && error.message.includes('does not have a separate CDP session'))
        return page.context().newCDPSession(page);
      throw error;
    });
  const audioContexts = new Set<string>();
  session.on('WebAudio.contextCreated', ({ context }) => audioContexts.add(context.contextId));
  session.on('WebAudio.contextWillBeDestroyed', ({ contextId }) => audioContexts.delete(contextId));
  session.on('close', () => audioContexts.clear());
  await session.send('WebAudio.enable');
  return audioContexts;
}
