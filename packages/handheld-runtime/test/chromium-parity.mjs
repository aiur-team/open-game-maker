import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const tests = fileURLToPath(new URL('.', import.meta.url));
const fixtures = join(tests, 'conformance');
const runtime = join(tests, '../build/x86/ogmrt');
const matrix = JSON.parse(await readFile(join(fixtures, 'matrix.json'), 'utf8'));
const origin = 'https://ogm-conformance.test';
const width = 320;
const height = 240;

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../../sdk/src/mini/shim.ts', import.meta.url))],
  write: false,
  bundle: true,
  format: 'iife',
  globalName: 'MiniShim',
});
const scratch = await mkdtemp(join(tmpdir(), 'ogm-canvas-'));
let browser;
try {
  const angle = process.env.GM_VERIFY_SOFTWARE_GL === '1' ? 'swiftshader' : 'gl-egl';
  browser = await chromium.launch({
    args: process.argv.includes('--disable-gpu')
      ? ['--disable-gpu', '--disable-accelerated-2d-canvas']
      : [`--use-angle=${angle}`, '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const pages = (await readdir(fixtures)).filter((name) => name.endsWith('.js')).sort();
  if (pages.length !== Object.keys(matrix).length) throw new Error('Conformance manifest must list every page');
  const environment = { ...process.env };
  delete environment.OGM_MEM_KB;
  delete environment.OGM_IMAGE_KB;
  delete environment.OGM_EPOCH_MS;

  let failed = 0;
  for (const name of pages) {
    const scenario = name.slice(0, -3);
    const { ticks, exact } = matrix[scenario];
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    try {
      await page.route(`${origin}/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/') return route.fulfill({ body: '<!doctype html>', contentType: 'text/html' });
        if (/^\/[\w.-][\w./-]*\.png$/i.test(pathname) && !pathname.split('/').includes('..')) {
          try {
            const body = await readFile(join(fixtures, pathname.slice(1)));
            return route.fulfill({ body, contentType: 'image/png' });
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        return route.fulfill({ status: 404, body: 'Not found' });
      });
      await page.goto(origin);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const source = await readFile(join(fixtures, name), 'utf8');
      const capture = await page.evaluate(drawInShim, { source, ticks, width, height });
      if (pageErrors.length) throw new AggregateError(pageErrors, pageErrors.map(String).join('\n'));
      const chromiumFrame = PNG.sync.read(Buffer.from(capture, 'base64'));

      const nativePath = join(scratch, `${scenario}.png`);
      execFileSync(
        runtime,
        [
          join(fixtures, name),
          '--logical',
          '320x240',
          '--ticks',
          String(ticks),
          '--dump',
          `${ticks - 1}:${nativePath}`,
        ],
        { env: environment, timeout: 25_000, stdio: 'pipe' },
      );
      const nativeFrame = PNG.sync.read(await readFile(nativePath));
      if ([chromiumFrame, nativeFrame].some((frame) => frame.width !== width || frame.height !== height)) {
        throw new Error(`Expected both frames to be ${width}x${height}`);
      }
      const differing = pixelmatch(chromiumFrame.data, nativeFrame.data, null, width, height, {
        threshold: 0.1,
        includeAA: true,
      });
      let mismatches = 0;
      for (let offset = 0; offset < nativeFrame.data.length; offset += 4) {
        if (nativeFrame.data.readUInt32BE(offset) !== chromiumFrame.data.readUInt32BE(offset)) mismatches++;
      }
      console.log(`${scenario}: ${differing} differing pixels, ${mismatches} exact mismatches`);
      if (differing || (exact && mismatches)) failed++;
    } catch (error) {
      console.error(`${scenario}: ${error.stack ?? error}`);
      failed++;
    } finally {
      await page.close();
    }
  }
  if (failed) throw new Error(`${failed} conformance page(s) failed`);
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}

async function drawInShim({ source, ticks, width, height }) {
  // Capture the host's 2D context before the game realm denies DOM access.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true });
  const opaque = document.createElement('canvas');
  opaque.width = width;
  opaque.height = height;
  const output = opaque.getContext('2d', { alpha: false });
  const taskMarker = document.createElement('details');
  const entry = document.createElement('script');
  const appendEntry = document.body.appendChild.bind(document.body);

  let now = 0;
  let nextId = 1;
  let firingTimers = false;
  const timers = new Map();
  const frames = new Map();
  const realSetTimeout = globalThis.setTimeout;
  const realNow = Date.now;
  const deadline = realNow() + 25_000;
  const rejections = new Map();
  globalThis.addEventListener('unhandledrejection', (event) => {
    event.preventDefault();
    rejections.set(event.promise, event.reason);
  });
  globalThis.addEventListener('rejectionhandled', (event) => rejections.delete(event.promise));
  const schedule = (callback, delay, args, repeat) => {
    if (typeof callback !== 'function') throw new TypeError('timer callback must be a function');
    const interval = Math.min(Math.max(Number(delay) || 0, repeat || firingTimers ? 1 : 0), 2147483647);
    const id = nextId++;
    timers.set(id, { id, due: now + interval, interval: repeat ? interval : 0, callback, args });
    return id;
  };
  Object.defineProperty(performance, 'now', { value: () => now });
  globalThis.setTimeout = (callback, delay, ...args) => schedule(callback, delay, args, false);
  globalThis.setInterval = (callback, delay, ...args) => schedule(callback, delay, args, true);
  globalThis.clearTimeout = globalThis.clearInterval = (id) => {
    timers.delete(Number(id));
  };
  globalThis.requestAnimationFrame = (callback) => {
    if (typeof callback !== 'function') throw new TypeError('frame callback must be a function');
    const id = nextId++;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(Number(id));
  };

  const mini = MiniShim.installMiniRealm(canvas);
  let pendingImages = 0;
  globalThis.ogm = Object.freeze({
    ...mini,
    async loadImage(path) {
      pendingImages++;
      try {
        return await mini.loadImage(path);
      } finally {
        pendingImages--;
      }
    },
  });

  async function checkpoint() {
    // The native image loader settles within the same tick. Let the browser's
    // async fetch and decode finish before advancing the virtual clock.
    do {
      await new Promise((resolve) => realSetTimeout(resolve, 0));
      if (pendingImages && realNow() >= deadline) throw new Error('Timed out waiting for Mini image loads');
    } while (pendingImages);
    // Flush both rejection events before checking what is still unhandled.
    await new Promise((resolve) => {
      taskMarker.addEventListener('toggle', resolve, { once: true });
      taskMarker.open = !taskMarker.open;
    });
    if (rejections.size) {
      const reasons = [...rejections.values()];
      throw new AggregateError(reasons, reasons.map(String).join('\n'));
    }
  }

  // Native evaluates classic entries in global scope, then drains jobs before
  // ticking. An entry promise can stay pending while it awaits a frame or timer.
  entry.textContent = source;
  appendEntry(entry);
  await checkpoint();
  for (let tick = 0; tick < ticks; tick++) {
    now = (tick * 1000) / 60;
    firingTimers = true;
    for (;;) {
      const next = [...timers.values()].sort((a, b) => a.due - b.due || a.id - b.id)[0];
      if (!next || next.due > now) break;
      if (next.interval) next.due += next.interval;
      else timers.delete(next.id);
      Reflect.apply(next.callback, globalThis, next.args);
    }
    firingTimers = false;
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      frames.delete(id);
      if (callback) callback(now);
    }
    if (typeof globalThis.tick === 'function') globalThis.tick(tick);
    await checkpoint();
  }

  output.fillStyle = '#000';
  output.fillRect(0, 0, width, height);
  output.drawImage(canvas, 0, 0);
  return opaque.toDataURL('image/png').split(',')[1];
}
