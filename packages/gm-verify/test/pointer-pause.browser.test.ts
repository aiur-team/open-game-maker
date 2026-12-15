import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import type { Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { hostFrameUrl, launch } from '../src/browser.js';
import { exposeStandardPad } from '../src/qa/standard-pad.js';
import { serveStatic } from '../src/server.js';

const shellDir = fileURLToPath(new URL('../dist/shell/', import.meta.url));
const gameDir = fileURLToPath(new URL('../fixtures/stub-game/', import.meta.url));
let shell: Awaited<ReturnType<typeof serveStatic>>;
let game: Awaited<ReturnType<typeof serveStatic>>;

beforeAll(async () => {
  shell = await serveStatic(shellDir);
  game = await serveStatic(gameDir);
});

afterAll(async () => {
  await shell.close();
  await game.close();
});

async function installPointerGame(page: Page) {
  await page.route('**/g/local/local/index.html**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.addInitScript(() => {
    if (window.parent === window) return;
    let connected = false;
    const hello = () =>
      window.parent.postMessage(JSON.stringify({ v: 1, id: 'hello', t: 'hello', payload: { protocol: 1 } }), '*');
    const timer = setInterval(hello, 100);
    window.addEventListener('message', (event) => {
      if (connected || !event.ports[0]) return;
      connected = true;
      clearInterval(timer);
      const port = event.ports[0];
      port.onmessage = ({ data }) => {
        const { t, payload } = JSON.parse(data);
        if (t === 'lifecycle.pause')
          document.body.dataset.pauses = String(Number(document.body.dataset.pauses ?? 0) + 1);
        if (t === 'lifecycle.resume')
          document.body.dataset.resumes = String(Number(document.body.dataset.resumes ?? 0) + 1);
        if (t === 'input.frame' && payload.actions.click === true)
          document.body.dataset.clicks = String(Number(document.body.dataset.clicks ?? 0) + 1);
      };
      const send = (t: string, payload: unknown) => port.postMessage(JSON.stringify({ v: 1, id: t, t, payload }));
      send('ready', {
        protocol: 1,
        marks: [],
        firstFrameSignal: true,
        startupHold: true,
        manifest: {
          id: 'pointer-fixture',
          sdk: '^1.0.0',
          title: 'Pointer Fixture',
          inputs: {
            actions: { cursor: 'stick', click: 'button', context: 'button', drag: 'button', zoom: 'axis' },
            controls: {
              gameplay: {
                layout: 'tap',
                kind: 'pointer',
                pointer: { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' },
                buttons: [],
              },
            },
          },
          presentation: { orientation: 'any', minLogical: { w: 800, h: 400 }, fit: 'responsive' },
          view: 'topdown',
          dimension: '2d',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          saves: false,
          overrides: { aliases: {}, retired: [] },
        },
      });
      send('load.frame', {});
    });
    hello();
  });
}

it.each([false, true])('pauses a pointer game once per Escape or Start (conformance: %s)', async (conformance) => {
  const { GM_VERIFY_SOFTWARE_GL: software = false } = loadEnv('gm-verify-pointer-test', {
    GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false },
  });
  const browser = await launch(software);
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch: true });
    await installPointerGame(page);
    const url = new URL(hostFrameUrl(shell.url, game.url, 'mobile', 'Pointer Fixture'));
    if (conformance) url.searchParams.set('shimConformance', '1');
    await page.goto(url.href);
    await page.waitForFunction(() => Reflect.get(window, '__gmBootReady') === true);
    const gameBody = page.frameLocator('iframe[title="Game"]').locator('body');
    if (conformance) {
      await page.evaluate(() => Reflect.get(window, '__ogmConformanceHost').releaseStartup());
      await expect.poll(() => gameBody.getAttribute('data-resumes')).toBe('1');
      await gameBody.evaluate((body) => delete body.dataset.resumes);
    }
    const surface = page.getByRole('group', { name: 'Game pointer', exact: true });
    await surface.focus();
    await page.keyboard.press('Escape');
    await expect.poll(() => gameBody.getAttribute('data-pauses')).toBe('1');
    if (conformance) {
      expect(await page.evaluate(() => Reflect.get(window, '__ogmConformanceHost').observe().hostPauses)).toBe(1);
      await page.evaluate(() => Reflect.get(window, '__ogmConformanceHost').resume());
    } else {
      await page.keyboard.press('Escape');
    }
    await expect.poll(() => gameBody.getAttribute('data-resumes')).toBe('1');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect.poll(() => gameBody.getAttribute('data-pauses')).toBe('2');
    await page.getByRole('button', { name: 'Resume game' }).click();
    await expect.poll(() => gameBody.getAttribute('data-resumes')).toBe('2');
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    await expect.poll(() => gameBody.getAttribute('data-pauses')).toBe('3');
    await page.getByRole('button', { name: 'Resume game' }).tap();
    await expect.poll(() => gameBody.getAttribute('data-resumes')).toBe('3');

    await page.evaluate(exposeStandardPad, { buttons: [], axes: [] });
    await page.evaluate(exposeStandardPad, { buttons: [9], axes: [] });
    await expect.poll(() => gameBody.getAttribute('data-pauses')).toBe('4');
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await gameBody.getAttribute('data-pauses')).toBe('4');
    expect(await gameBody.getAttribute('data-resumes')).toBe('3');
    await page.evaluate(exposeStandardPad, { buttons: [0], axes: [] });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await page.evaluate(exposeStandardPad, { buttons: [0, 9], axes: [] });
    await expect.poll(() => gameBody.getAttribute('data-resumes')).toBe('4');
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await gameBody.getAttribute('data-pauses')).toBe('4');
    expect(await gameBody.getAttribute('data-resumes')).toBe('4');
    expect(await gameBody.getAttribute('data-clicks')).toBeNull();
    await page.evaluate(exposeStandardPad, { buttons: [], axes: [] });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await page.evaluate(exposeStandardPad, { buttons: [0], axes: [] });
    await expect.poll(() => gameBody.getAttribute('data-clicks')).toBe('1');
    if (conformance)
      expect(await page.evaluate(() => Reflect.get(window, '__ogmConformanceHost').observe().hostPauses)).toBe(4);
  } finally {
    await browser.close();
  }
});
