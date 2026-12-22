import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

const sdk = fileURLToPath(new URL('../../../', import.meta.url));
const template = fileURLToPath(new URL('../../../../game-repo-template/templates/standalone/', import.meta.url));

declare global {
  interface Window {
    standaloneFrameMessages: number;
    standaloneHost: {
      messages: Array<{ t: string; payload?: { manifest?: { asyncSaves?: boolean } } }>;
      restore(kind?: 'invalid' | 'missing'): Promise<{ t: string; payload?: { code?: string } }>;
      capture(): Promise<{ t: string; code?: string; state?: string }>;
      send(type: string, payload: unknown): void;
    };
  }
}

async function buildHost() {
  const source = `
    import { openHostBridge } from '@ogm/iframe-bridge';
    import { createExternalStorage } from ${JSON.stringify(join(sdk, 'src/external/storage.ts'))};
    import { createExternalGame } from ${JSON.stringify(join(template, 'src/adapter.ts'))};
    import { createEngine } from ${JSON.stringify(join(template, 'upstream/engine.ts'))};
    import manifest from ${JSON.stringify(join(template, 'gm.manifest.json'))};
    const adapter = createExternalGame(manifest, createEngine(), { title: 'Fixture', onStep: () => () => {}, draw() {} });
    const storage = createExternalStorage(adapter.storage.config);
    const missing = await storage.capture();
    storage.localStorage.setItem('save', JSON.stringify([19, 128, 27]));
    const saved = await storage.capture();
    storage.localStorage.setItem('save', JSON.stringify([1, 2]));
    const invalid = await storage.capture();
    const frame = document.querySelector('iframe');
    const messages = [];
    const bridge = openHostBridge(frame, {
      gameOrigin: location.origin,
      validate: (raw) => raw,
      onMessage: (message) => messages.push(message),
      hello: { v: 1, id: 'hello', t: 'hello', payload: {
        protocol: 1, capabilities: location.search.includes('pause-only') ? ['host.pause'] : ['host.pause', 'host.menuResume'], mode: 'play',
        build: 'published', playerIndex: 0, startupHold: true,
      } },
    });
    let next = 0;
    window.standaloneHost = {
      messages,
      async restore(kind) {
        await bridge.ready;
        const payload = kind === 'invalid' ? invalid : kind === 'missing' ? missing : saved;
        return bridge.request({ v: 1, id: 'restore-' + ++next, t: 'save.restore', payload });
      },
      async capture() {
        const reply = await bridge.request({ v: 1, id: 'capture-' + ++next, t: 'save.capture', payload: {} });
        if (reply.t !== 'save.captured') return { t: reply.t, code: reply.payload.code };
        const decoded = createExternalStorage(adapter.storage.config);
        await decoded.restore(reply.payload.save);
        const state = decoded.localStorage.getItem('save');
        decoded.dispose();
        return { t: reply.t, state };
      },
      send(t, payload) { bridge.send({ v: 1, id: 'host-' + ++next, t, payload }); },
    };
    frame.src = '/game.html';
  `;
  const result = await build({
    stdin: { contents: source, resolveDir: sdk, loader: 'js' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    alias: { '@gm/sdk/shim-core': join(sdk, 'src/shim-core/index.ts'), zod: join(sdk, 'node_modules/zod') },
  });
  return result.outputFiles[0]!.contents;
}

async function serveTemplate() {
  const result = await build({
    entryPoints: [join(template, 'src/main.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.MODE': '"production"' },
    alias: {
      '@gm/sdk/external': join(sdk, 'src/external/index.ts'),
      '@gm/sdk/shim-core': join(sdk, 'src/shim-core/index.ts'),
      zod: join(sdk, 'node_modules/zod'),
    },
    plugins: [
      {
        name: 'standalone-upstream',
        setup(builder) {
          builder.onResolve({ filter: /generated\/upstream\/engine\.js$/ }, () => ({
            path: join(template, 'upstream/engine.ts'),
          }));
        },
      },
    ],
  });
  const html = (await readFile(join(template, 'index.html'), 'utf8')).replace('/src/main.ts', '/game.js');
  const host = await buildHost();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/' || path === '/game.html') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(html);
    } else if (path === '/host') {
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<iframe></iframe><script type="module" src="/host.js"></script>');
    } else if (path === '/host.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(host);
    } else if (path === '/game.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(result.outputFiles[0]!.contents);
    } else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

test('the standalone template boots, reports its first frame once, and accepts keyboard input', async ({ page }) => {
  const server = await serveTemplate();
  try {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
    );
    await page.addInitScript(() => {
      window.standaloneFrameMessages = 0;
      const send = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, transfer?: Transferable[]) {
        if (typeof message === 'string' && JSON.parse(message).t === 'load.frame') window.standaloneFrameMessages++;
        return Reflect.apply(send, this, [message, transfer ?? []]);
      } as typeof send;
    });
    await page.goto(server.origin);
    await expect.poll(() => page.evaluate(() => window.standaloneFrameMessages)).toBe(1);
    const canvas = page.locator('#game');
    const pixel = () =>
      canvas.evaluate((element: HTMLCanvasElement) => [...element.getContext('2d')!.getImageData(155, 90, 1, 1).data]);
    const before = await pixel();
    await canvas.focus();
    await page.keyboard.down('ArrowRight');
    await expect.poll(pixel).not.toEqual(before);
    await page.keyboard.up('ArrowRight');
    expect(await page.evaluate(() => window.standaloneFrameMessages)).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test('hosted startup restores before rendering and menu resume does not reopen pause', async ({ page }) => {
  const server = await serveTemplate();
  try {
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
    );
    await page.goto(`${server.origin}/host`);
    const count = (type: string) =>
      page.evaluate((name) => window.standaloneHost?.messages.filter(({ t }) => t === name).length ?? 0, type);
    await expect.poll(() => count('ready')).toBe(1);
    await expect.poll(() => count('load.progress')).toBeGreaterThan(0);
    expect(
      await page.evaluate(() => window.standaloneHost.messages.find(({ t }) => t === 'ready')?.payload?.manifest),
    ).toMatchObject({ asyncSaves: true });
    await page.waitForTimeout(200);
    expect(await count('load.frame')).toBe(0);
    expect(await page.evaluate(() => window.standaloneHost.capture())).toMatchObject({
      t: 'error',
      code: 'save_unavailable',
    });
    expect(await page.evaluate(() => window.standaloneHost.restore())).toMatchObject({ t: 'save.restored' });
    expect(await page.evaluate(() => window.standaloneHost.restore('invalid'))).toMatchObject({
      t: 'error',
      payload: { code: 'save_restore_failed' },
    });
    expect(await page.evaluate(() => window.standaloneHost.restore('missing'))).toMatchObject({
      t: 'error',
      payload: { code: 'save_restore_failed' },
    });
    expect(await count('load.frame')).toBe(0);
    await page.evaluate(() => window.standaloneHost.send('lifecycle.resume', {}));
    await expect.poll(() => count('load.frame')).toBe(1);
    const pixel = await page
      .frameLocator('iframe')
      .locator('#game')
      .evaluate((element: HTMLCanvasElement) => [...element.getContext('2d')!.getImageData(45, 90, 1, 1).data]);
    expect(pixel).not.toEqual([22, 25, 34, 255]);
    await page.evaluate(() =>
      window.standaloneHost.send('input.frame', {
        playerIndex: 0,
        tick: 1,
        source: 'gamepad',
        actions: { a: true },
      }),
    );
    await expect
      .poll(() => page.evaluate(() => window.standaloneHost.capture()))
      .toMatchObject({
        t: 'save.captured',
        state: '[19,129,74]',
      });
    await page.evaluate(() =>
      window.standaloneHost.send('input.frame', {
        playerIndex: 0,
        tick: 2,
        source: 'gamepad',
        actions: { start: true },
      }),
    );
    await expect.poll(() => count('host.pause')).toBe(1);
    await page.evaluate(() => {
      window.standaloneHost.send('lifecycle.pause', {});
      window.standaloneHost.send('lifecycle.resume', {});
      window.standaloneHost.send('navigation.menuResume', {});
    });
    await page.waitForTimeout(250);
    expect(await count('host.pause')).toBe(1);
  } finally {
    await server.close();
  }
});

test('a pause-only host can pause again after releasing Start while paused', async ({ page }) => {
  const server = await serveTemplate();
  try {
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
    );
    await page.goto(`${server.origin}/host?pause-only`);
    const count = (type: string) =>
      page.evaluate((name) => window.standaloneHost?.messages.filter(({ t }) => t === name).length ?? 0, type);
    await expect.poll(() => count('ready')).toBe(1);
    await page.evaluate(() => window.standaloneHost.send('lifecycle.resume', {}));
    await expect.poll(() => count('load.frame')).toBe(1);
    const start = (tick: number, held: boolean) =>
      page.evaluate(
        ({ tick, held }) =>
          window.standaloneHost.send('input.frame', {
            playerIndex: 0,
            tick,
            source: 'gamepad',
            actions: { start: held },
          }),
        { tick, held },
      );
    await start(1, true);
    await expect.poll(() => count('host.pause')).toBe(1);
    await page.evaluate(() => window.standaloneHost.send('lifecycle.pause', {}));
    await start(2, false);
    await page.evaluate(() => window.standaloneHost.send('lifecycle.resume', {}));
    await page.waitForTimeout(100);
    await start(3, true);
    await expect.poll(() => count('host.pause')).toBe(2);
  } finally {
    await server.close();
  }
});
