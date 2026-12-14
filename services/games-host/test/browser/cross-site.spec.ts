import { serve, type ServerType } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { markComplete } from '../../src/layout.js';
import { createApp } from '../../src/server.js';
import { startTestServer, type TestServer } from './helpers/parent-server.js';

test.describe('games origin browser boundary', () => {
  let allowedParent: TestServer;
  let blockedParent: TestServer;
  let gamesServer: ServerType;
  let gamesOrigin: string;
  let outsideHits: number;
  let outsideServer: TestServer;
  let root: string;

  test('loads nested legacy imports and runtime assets without exposing the draft grant', async ({ page }) => {
    const build = join(root, 'nested', 'b2');
    await mkdir(join(build, 'assets'), { recursive: true });
    await writeFile(
      join(build, 'index.html'),
      '<body><script type=module src=/g/nested/b2/assets/main.js></script></body>',
    );
    await writeFile(
      join(build, 'assets/main.js'),
      "import { value } from '/g/nested/b2/module.js'; fetch('/g/nested/b2/data.json').then(r => r.text()).then(data => { document.body.dataset.result = value + data; });",
    );
    await writeFile(join(build, 'module.js'), "export const value = 'module:';");
    await writeFile(join(build, 'data.json'), 'asset');
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await writeFile(
      join(build, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'nested',
        buildId: 'b2',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [],
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    await markComplete(build);
    await page.goto(`${gamesOrigin}/d/nested/b2/${'a'.repeat(43)}/`);
    await expect(page.locator('body')).toHaveAttribute('data-result', 'module:asset');
  });

  test.beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ogm-games-browser-'));
    const build = join(root, 'demo', 'b1');
    const fixture = fileURLToPath(new URL('./fixtures/demo-build/', import.meta.url));
    await mkdir(dirname(build), { recursive: true });
    await cp(fixture, build, { recursive: true });
    await markComplete(build);
    const previewId = 'preview-11111111-1111-1111-1111-111111111111';
    const previewDir = join(root, '.previews', 'demo');
    const previewBuild = join(previewDir, '.builds', previewId);
    await mkdir(dirname(previewBuild), { recursive: true });
    await cp(fixture, previewBuild, { recursive: true });
    await markComplete(previewBuild);
    await writeFile(
      join(previewDir, '12.json'),
      JSON.stringify({
        gameId: 'demo',
        buildId: previewId,
        accessId: 'pv-11111111-1111-1111-1111-111111111111',
        accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        answered: false,
      }),
    );

    outsideHits = 0;
    outsideServer = await startTestServer((_request, response) => {
      outsideHits += 1;
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.end('outside');
    });

    let parentGameOrigin = '';
    allowedParent = await startTestServer((_request, response) => {
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' });
      response.end(parentHtml(parentGameOrigin, outsideServer.origin));
    });

    const app = createApp({
      root,
      appOrigin: allowedParent.origin,
      version: 'browser-test',
      workerScript: fileURLToPath(new URL('./fixtures/game-cache.js', import.meta.url)),
      authorize: async () => true,
      resolvePreview: async (_game, accessId) => accessId,
    });
    gamesServer = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    if (!gamesServer.listening) {
      await once(gamesServer, 'listening');
    }
    const address = gamesServer.address();
    if (address === null || typeof address === 'string') {
      throw new Error('games server did not bind a TCP port');
    }
    gamesOrigin = `http://127.0.0.1:${address.port}`;
    parentGameOrigin = gamesOrigin;

    blockedParent = await startTestServer((_request, response) => {
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' });
      response.end(parentHtml(gamesOrigin, outsideServer.origin));
    });
  });

  test.afterAll(async () => {
    gamesServer.close();
    await once(gamesServer, 'close');
    await Promise.all([allowedParent.close(), blockedParent.close(), outsideServer.close()]);
    await rm(root, { recursive: true, force: true });
  });

  test('allows only the configured parent and blocks outside access', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const iframe = page.locator('#game');
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
    await expect(iframe).toHaveAttribute('allow', 'autoplay; fullscreen; gamepad; microphone');
    const gameFrame = await waitForGameFrame(page, gamesOrigin);

    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await expect
      .poll(() =>
        gameFrame.evaluate(
          () =>
            Reflect.get(window, '__probe') as {
              cookie: string;
              fetchOutside: string;
              parentDocument: string;
            },
        ),
      )
      .toEqual({
        cookie: '',
        fetchOutside: 'blocked',
        parentDocument: 'blocked',
        serviceWorkerScope: `${gamesOrigin}/g/`,
      });
    expect(outsideHits).toBe(0);
  });

  test('forwards an existing game first-frame event across the origin boundary', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const gameFrame = await waitForGameFrame(page, gamesOrigin);
    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await page.evaluate(() => {
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__frameOrigin', event.origin);
      });
    });
    await gameFrame.evaluate(() => window.dispatchEvent(new Event('gm-frame-ready')));
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__frameOrigin'))).toBe(gamesOrigin);
  });

  test('releases the native audio gate from the cross-origin parent', async ({ page }) => {
    await page.goto(allowedParent.origin);
    await page.locator('#game').evaluate((iframe: HTMLIFrameElement, origin) => {
      iframe.src = `${origin}/g/demo/b1/index.html?frameObserver=2&entryAudio=hold`;
    }, gamesOrigin);
    await expect.poll(() => page.frames().some((frame) => frame.url().includes('entryAudio=hold'))).toBe(true);
    const frame = page.frames().find((candidate) => candidate.url().includes('entryAudio=hold'))!;
    await expect(frame.locator('#ready')).toHaveText('ready');
    const initial = await frame.evaluate(() => {
      const context = new AudioContext();
      const original = context.createGain.bind(context);
      let gate: GainNode | undefined;
      context.createGain = () => (gate = original());
      context.createOscillator().connect(context.destination);
      const schedule = gate!.gain.setTargetAtTime.bind(gate!.gain);
      gate!.gain.setTargetAtTime = (value, time, constant) => {
        Reflect.set(window, '__entryTarget', value);
        return schedule(value, time, constant);
      };
      return gate?.gain.value;
    });
    expect(initial).toBe(0);
    await page.locator('#game').evaluate((iframe: HTMLIFrameElement) => {
      iframe.contentWindow!.postMessage({ type: 'ogm.entry-audio.release.v1', volume: 0.5 }, '*');
    });
    await expect.poll(() => frame.evaluate(() => Reflect.get(window, '__entryTarget')), { timeout: 5000 }).toBe(0.5);
  });

  test('recognizes the first visible legacy canvas draw without a ready event', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const gameFrame = await waitForGameFrame(page, gamesOrigin);
    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await page.evaluate(() => {
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__drawFrameOrigin', event.origin);
      });
    });
    await gameFrame.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      canvas.style.opacity = '0';
      document.body.append(canvas);
      canvas.getContext('2d')!.fillRect(0, 0, 8, 8);
    });
    await gameFrame.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await page.evaluate(() => Reflect.get(window, '__drawFrameOrigin'))).toBeUndefined();
    await gameFrame.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      canvas.style.opacity = '1';
      canvas.style.position = 'fixed';
      canvas.style.left = '-100px';
      canvas.getContext('2d')!.fillRect(0, 0, 8, 8);
    });
    await gameFrame.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await page.evaluate(() => Reflect.get(window, '__drawFrameOrigin'))).toBeUndefined();
    await gameFrame.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      canvas.style.left = '0';
      canvas.getContext('2d')!.fillRect(0, 0, 0, 8);
    });
    // The earlier real draw becomes visible when the canvas moves into view.
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__drawFrameOrigin'))).toBe(gamesOrigin);
    expect(await gameFrame.evaluate(() => CanvasRenderingContext2D.prototype.fillRect.toString())).toContain(
      '[native code]',
    );
  });

  test('detects a path-only frame but ignores an empty path', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const gameFrame = await waitForGameFrame(page, gamesOrigin);
    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await page.evaluate(() =>
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__pathFrameOrigin', event.origin);
      }),
    );
    await gameFrame.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      document.body.append(canvas);
      const context = canvas.getContext('2d')!;
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(0, 0);
      context.stroke();
      context.beginPath();
      context.fill();
    });
    await gameFrame.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await page.evaluate(() => Reflect.get(window, '__pathFrameOrigin'))).toBeUndefined();
    await gameFrame.evaluate(() => {
      const context = document.querySelector('canvas')!.getContext('2d')!;
      context.beginPath();
      context.rect(0, 0, 8, 8);
      context.fill();
    });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__pathFrameOrigin'))).toBe(gamesOrigin);
  });

  test('detects copied SVG paths drawn before canvas attachment', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const gameFrame = await waitForGameFrame(page, gamesOrigin);
    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await page.evaluate(() =>
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__attachedFrameOrigin', event.origin);
      }),
    );
    await gameFrame.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      const path = new Path2D('M0 0 H8 V8 H0 Z');
      const copy = new Path2D(path);
      const composed = new Path2D();
      composed.addPath(copy);
      canvas.getContext('2d')!.fill(composed);
      document.body.append(canvas);
    });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__attachedFrameOrigin'))).toBe(gamesOrigin);
  });

  test('detects putImageData even when global alpha is zero', async ({ page }) => {
    await page.goto(allowedParent.origin);
    const gameFrame = await waitForGameFrame(page, gamesOrigin);
    await expect(gameFrame.locator('#ready')).toHaveText('ready');
    await page.evaluate(() =>
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__pixelsFrameOrigin', event.origin);
      }),
    );
    await gameFrame.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      document.body.append(canvas);
      const context = canvas.getContext('2d')!;
      context.globalAlpha = 0;
      const pixels = context.createImageData(1, 1);
      pixels.data.set([255, 0, 0, 255]);
      context.putImageData(pixels, 0, 0);
    });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__pixelsFrameOrigin'))).toBe(gamesOrigin);
  });

  for (const context of ['webgl', 'webgl2'] as const)
    test(`ignores ${context} offscreen passes before the visible canvas draw`, async ({ page }) => {
      await page.goto(allowedParent.origin);
      const gameFrame = await waitForGameFrame(page, gamesOrigin);
      await expect(gameFrame.locator('#ready')).toHaveText('ready');
      await page.evaluate(() =>
        window.addEventListener('message', (event) => {
          if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__webglFrameOrigin', event.origin);
        }),
      );
      await gameFrame.evaluate((kind) => {
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 8;
        document.body.append(canvas);
        const gl = canvas.getContext(kind)!;
        const vertex = gl.createShader(gl.VERTEX_SHADER)!;
        gl.shaderSource(
          vertex,
          'attribute vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); gl_PointSize = 1.0; }',
        );
        gl.compileShader(vertex);
        const fragment = gl.createShader(gl.FRAGMENT_SHADER)!;
        gl.shaderSource(fragment, 'precision mediump float; void main() { gl_FragColor = vec4(1.0); }');
        gl.compileShader(fragment);
        const program = gl.createProgram()!;
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, 'position');
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
        Reflect.set(window, '__testGl', gl);
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
        gl.drawArrays(gl.POINTS, 0, 1);
      }, context);
      await gameFrame.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
      expect(await page.evaluate(() => Reflect.get(window, '__webglFrameOrigin'))).toBeUndefined();
      await gameFrame.evaluate(() => {
        const gl = Reflect.get(window, '__testGl') as WebGLRenderingContext;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.drawArrays(gl.POINTS, 0, 0);
      });
      await gameFrame.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
      expect(await page.evaluate(() => Reflect.get(window, '__webglFrameOrigin'))).toBeUndefined();
      await gameFrame.evaluate(() => {
        const gl = Reflect.get(window, '__testGl') as WebGLRenderingContext;
        gl.drawArrays(gl.POINTS, 0, 1);
      });
      await expect.poll(() => page.evaluate(() => Reflect.get(window, '__webglFrameOrigin'))).toBe(gamesOrigin);
    });

  test('forwards the observer event from an opaque preview', async ({ page }) => {
    await page.goto(allowedParent.origin);
    await page.evaluate((origin) => {
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'ogm.frame.ready.v2') Reflect.set(window, '__previewFrameOrigin', event.origin);
      });
      const frame = document.createElement('iframe');
      frame.sandbox.add('allow-scripts', 'allow-pointer-lock');
      frame.src = `${origin}/p/demo/pv-11111111-1111-1111-1111-111111111111/index.html?frameObserver=2`;
      document.body.append(frame);
    }, gamesOrigin);
    await expect.poll(() => page.frames().some((frame) => frame.url().includes('/p/demo/'))).toBe(true);
    const preview = page.frames().find((frame) => frame.url().includes('/p/demo/'))!;
    await preview.waitForLoadState('load');
    await preview.evaluate(() => window.dispatchEvent(new Event('gm-frame-ready')));
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__previewFrameOrigin'))).toBe('null');
  });

  test('blocks a parent outside frame-ancestors', async ({ page }) => {
    const consoleMessages: string[] = [];
    page.on('console', (message) => consoleMessages.push(message.text()));

    await page.goto(blockedParent.origin);

    await expect.poll(() => consoleMessages.some((message) => message.includes('frame-ancestors'))).toBe(true);
    expect(page.frames().some((frame) => frame.url().startsWith(`${gamesOrigin}/g/`))).toBe(false);
  });
});

function parentHtml(gamesOrigin: string, outsideOrigin: string): string {
  const source = `${gamesOrigin}/g/demo/b1/index.html?frameObserver=2&outside=${encodeURIComponent(`${outsideOrigin}/x`)}`;
  return `<!doctype html>
<html lang="en">
  <body>
    <iframe
      id="game"
      title="Game"
      sandbox="allow-scripts allow-same-origin allow-pointer-lock"
      allow="autoplay; fullscreen; gamepad; microphone"
      src="${source}"
    ></iframe>
  </body>
</html>`;
}

async function waitForGameFrame(page: import('@playwright/test').Page, gamesOrigin: string) {
  await expect.poll(() => page.frames().some((frame) => frame.url().startsWith(`${gamesOrigin}/g/`))).toBe(true);
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${gamesOrigin}/g/`));
  if (frame === undefined) {
    throw new Error('game frame did not load');
  }
  return frame;
}
