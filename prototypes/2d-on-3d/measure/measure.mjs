/*
 * Measures the two builds in the same way, one after the other, and writes results.json:
 *   node prototypes/2d-on-3d/measure/build.mjs <folder>
 *   node prototypes/2d-on-3d/measure/measure.mjs <folder> [download sharp frames]
 * Chromium draws with its software renderer, so a time is no phone's: it only compares the two.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

import { chromium } from '../../../apps/web/node_modules/@playwright/test/index.mjs';
import { CHART } from './chart.mjs';

const folder = resolve(process.argv[2] ?? 'missing');
const wanted = process.argv.slice(3);
const does = (part) => wanted.length === 0 || wanted.includes(part);
const KINDS = ['2d', 'proof'];
const ROUNDS = 7;
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };

const packed = new Map();
const pack = (file) => {
  if (!packed.has(file)) {
    const body = readFileSync(file);
    const brotli = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
    packed.set(file, { body, zip: gzipSync(body, { level: 9 }), brotli });
  }
  return packed.get(file);
};
let asked = [];
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  const file = join(folder, path.endsWith('/') ? `${path}index.html` : path);
  if (!file.startsWith(folder) || !existsSync(file)) return void response.writeHead(404).end();
  const { body, zip, brotli } = pack(file);
  asked.push({ path: path.split('/').slice(2).join('/') || 'index.html', plain: body.length, gzip: zip.length, brotli });
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip' });
  response.end(zip);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const at = (build) => `http://127.0.0.1:${server.address().port}/${build}/`;

const launch = () => chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const sorted = (values) => [...values].sort((a, b) => a - b);
const round = (value) => Math.round(value * 100) / 100;
const part = (values, share) => sorted(values)[Math.min(values.length - 1, Math.floor(values.length * share))];
const summary = (values) => ({ median: round(part(values, 0.5)), from: round(Math.min(...values)), to: round(Math.max(...values)) });
const ready = (page) => page.waitForFunction(() => window.__ready === true, undefined, { timeout: 120_000 });
/** The moment the game says it can be played, on the page's own clock. */
const clockReady = () => {
  const look = () => (window.__ready ? (window.__readyAt = performance.now()) : setTimeout(look, 5));
  look();
};

/** The stick held to the right (1), the left (-1) or let go (0). Without the app round it, a game hears no keyboard. */
const push = (page, x) =>
  page.evaluate(
    (x) => window.__gm.inject({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { move: { x, y: 0 } } }),
    x,
  );
const playerAt = (page) => page.evaluate(() => window.__gm.renderGameToText().state.players[0].pos.x);

/** What the published build asks for until it stands still, packed as a web server would. */
async function download() {
  const result = {};
  for (const kind of KINDS) {
    const browser = await launch();
    const page = await browser.newPage(PHONE);
    asked = [];
    await page.goto(at(`${kind}-published`), { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const sum = (key) => asked.reduce((total, file) => total + file[key], 0);
    result[kind] = { plain: sum('plain'), gzip: sum('gzip'), brotli: sum('brotli'), files: asked };
    await browser.close();
  }
  return result;
}

/** From opening the address until the game is ready: a fresh browser each time, the two in turn. */
async function load() {
  /* Packed before, so the first visit does not wait for that. */
  for (const kind of KINDS)
    for (const entry of readdirSync(join(folder, `${kind}-draft`), { recursive: true, withFileTypes: true }))
      if (entry.isFile()) pack(join(entry.parentPath, entry.name));
  const profiles = {
    'no slowdown': {},
    'slow 4G, CPU 4x slower': { cpu: 4, net: { latency: 150, downloadThroughput: 204_800, uploadThroughput: 96_000 } },
  };
  const result = {};
  for (const [name, { cpu, net }] of Object.entries(profiles)) {
    const times = { '2d': [], proof: [] };
    for (let index = 0; index < ROUNDS; index++)
      for (const kind of KINDS) {
        const browser = await launch();
        const page = await browser.newPage(PHONE);
        await page.addInitScript(clockReady);
        const cdp = await page.context().newCDPSession(page);
        if (cpu) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
        await cdp.send('Network.enable');
        if (net) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...net });
        await page.goto(at(`${kind}-draft`), { waitUntil: 'commit' });
        await page.waitForFunction(() => window.__readyAt > 0, undefined, { timeout: 120_000 });
        times[kind].push(await page.evaluate(() => window.__readyAt));
        await browser.close();
      }
    result[name] = Object.fromEntries(KINDS.map((kind) => [kind, summary(times[kind])]));
  }
  return result;
}

const memoryOf = (pid) =>
  Number(/^Pss:\s+(\d+)/mu.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))[1]) / 1024;

/** Six seconds of walking to the right with the clock of the game running, on one screen size. */
async function walk(kind, screen) {
  const [build, query = ''] = kind.split('?');
  const browser = await launch();
  const page = await browser.newPage(screen);
  await page.goto(`${at(`${build}-draft`)}?${query}`, { waitUntil: 'commit' });
  await ready(page);
  const cdp = await page.context().newCDPSession(page);
  const root = await browser.newBrowserCDPSession();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  const numbers = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const { processInfo } = await root.send('SystemInfo.getProcessInfo');
    const metric = (name) => metrics.find((entry) => entry.name === name).value;
    const cpu = (type) => processInfo.filter((entry) => entry.type === type).reduce((sum, { cpuTime }) => sum + cpuTime, 0);
    return { task: metric('TaskDuration'), gpu: cpu('GPU'), heap: metric('JSHeapUsedSize'), processInfo };
  };
  await push(page, 1);
  await page.waitForTimeout(500);
  const started = await playerAt(page);
  const before = await numbers();
  const gaps = await page.evaluate(
    () =>
      new Promise((done) => {
        const gaps = [];
        let last = performance.now();
        const end = last + 6000;
        const tick = (now) => {
          gaps.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else done(gaps.slice(1));
        };
        requestAnimationFrame(tick);
      }),
  );
  const after = await numbers();
  if ((await playerAt(page)) < started + 300) throw new Error(`the player of ${kind} did not walk`);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { heap, processInfo } = await numbers();
  const memory = (type) => processInfo.filter((entry) => entry.type === type).reduce((sum, { id }) => sum + memoryOf(id), 0);
  const info = await page.evaluate(() => window.__gm.renderInfo());
  const size = await page.evaluate(() => {
    const { width, height } = document.querySelector('canvas');
    return `${width}x${height}`;
  });
  const result = {
    gapMedian: part(gaps, 0.5),
    gap95: part(gaps, 0.95),
    mainThread: ((after.task - before.task) * 1000) / gaps.length,
    drawing: ((after.gpu - before.gpu) * 1000) / gaps.length,
    heapMB: heap / 1e6,
    pageMB: memory('renderer'),
    graphicsMB: memory('GPU'),
  };
  await browser.close();
  return { result, calls: info.calls, size };
}

async function frames() {
  const kinds = [...KINDS, 'proof?fine'];
  const screens = { '640x480, one to one': { viewport: { width: 640, height: 480 } }, 'phone 844x390 at 3x': PHONE };
  const result = {};
  for (const [name, screen] of Object.entries(screens)) {
    const runs = Object.fromEntries(kinds.map((kind) => [kind, []]));
    for (let index = 0; index < ROUNDS; index++) for (const kind of kinds) runs[kind].push(await walk(kind, screen));
    result[name] = Object.fromEntries(
      kinds.map((kind) => [
        kind,
        {
          canvas: runs[kind][0].size,
          drawCalls: runs[kind][0].calls,
          ...Object.fromEntries(
            Object.keys(runs[kind][0].result).map((key) => [key, summary(runs[kind].map((run) => run.result[key]))]),
          ),
        },
      ]),
    );
  }
  return result;
}

/** The pixels of a screenshot, read in a page of their own. */
const pixels = (reader, png) =>
  reader.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    window.shots = [...(window.shots ?? []), context.getImageData(0, 0, bitmap.width, bitmap.height)];
    return window.shots.length - 1;
  }, png.toString('base64'));

/**
 * Walks until the picture moves, then saves 24 frames in a row. In the rows of the chart it counts
 * - blurred: pixels that are neither black, white nor background;
 * - shimmer: pixels that still differ from the frame before once the picture is slid back by the whole number of screen
 *   pixels that fits best. A picture that only moves has none.
 */
async function sharp() {
  /* The third one is the 2D starter with its picture shown at a whole number of screen pixels, by style alone. */
  const builds = { '2d': '2d', proof: 'proof', '2d, whole number': '2d' };
  const screens = {
    '640x480 window': { viewport: { width: 640, height: 480 } },
    '1280x960 window': { viewport: { width: 1280, height: 960 } },
    'laptop 1440x900 at 2x': { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
    'phone 844x390 at 3x': PHONE,
  };
  const result = {};
  for (const [name, screen] of Object.entries(screens)) {
    result[name] = {};
    for (const [kind, build] of Object.entries(builds)) {
      const browser = await launch();
      const reader = await browser.newPage();
      const page = await browser.newPage(screen);
      await page.goto(`${at(`${build}-chart`)}?build=test`, { waitUntil: 'commit' });
      await ready(page);
      if (kind !== build) await page.addStyleTag({ content: wholeNumber(screen) });
      await push(page, 1);
      await page.evaluate(() => { for (let step = 0; step < 150; step++) window.__gm.advanceTime(1000 / 60); });
      const box = await page.locator('canvas').boundingBox();
      for (let index = 0; index < 24; index++) {
        await page.evaluate(() => window.__gm.advanceTime(1000 / 60));
        await pixels(reader, await page.screenshot());
      }
      const dpr = screen.deviceScaleFactor ?? 1;
      const area = { left: box.x * dpr, top: box.y * dpr, width: box.width * dpr, scale: (box.width * dpr) / 640 };
      result[name][kind] = {
        scale: round(area.scale),
        pictureHeight: `${Math.round((box.height / screen.viewport.height) * 100)}%`,
        ...(await reader.evaluate(compareShots, { area, chart: CHART })),
      };
      await browser.close();
    }
  }
  return result;
}

function wholeNumber({ viewport, deviceScaleFactor: dpr = 1 }) {
  const scale = Math.floor(Math.min((viewport.width * dpr) / 640, (viewport.height * dpr) / 480));
  const [width, height] = [(640 * scale) / dpr, (480 * scale) / dpr];
  const edge = (room, size) => Math.floor(((room - size) * dpr) / 2) / dpr;
  const [top, left] = [edge(viewport.height, height), edge(viewport.width, width)];
  return `canvas { image-rendering: pixelated !important; width: ${width}px !important; height: ${height}px !important;
    margin: ${top}px 0 0 ${left}px !important; }`;
}

function compareShots({ area, chart }) {
  const shots = window.shots;
  const { width } = shots[0];
  const [top, bottom] = [chart.top + 4, chart.top + chart.size - 4].map((y) => Math.round(area.top + y * area.scale));
  const [left, right] = [Math.ceil(area.left) + 2, Math.floor(area.left + area.width) - 2];
  const near = (data, at, [r, g, b]) =>
    Math.abs(data[at] - r) + Math.abs(data[at + 1] - g) + Math.abs(data[at + 2] - b) <= 12;
  const colours = { background: [22, 25, 34], black: [0, 0, 0], white: [255, 255, 255] };
  let blurred = 0;
  let inChart = 0;
  for (const { data } of shots)
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) {
        const at = (y * width + x) * 4;
        if (near(data, at, colours.background)) continue;
        inChart++;
        if (!near(data, at, colours.black) && !near(data, at, colours.white)) blurred++;
      }
  const most = Math.ceil(area.scale * 8);
  const differing = (now, last, shift, step) => {
    let differ = 0;
    let all = 0;
    for (let y = top; y < bottom; y += step)
      for (let x = left; x < right - most; x++) {
        const [here, there] = [(y * width + x) * 4, (y * width + x + shift) * 4];
        const isBackground = near(now, here, colours.background) && near(last, there, colours.background);
        if (isBackground) continue;
        all++;
        const away = [0, 1, 2].reduce((sum, c) => sum + Math.abs(now[here + c] - last[there + c]), 0);
        if (away > 24) differ++;
      }
    return differ / all;
  };
  const shimmer = [];
  const shifts = [];
  for (let index = 1; index < shots.length; index++) {
    const [last, now] = [shots[index - 1].data, shots[index].data];
    let best = 0;
    let least = Infinity;
    for (let shift = 0; shift <= most; shift++) {
      const share = differing(now, last, shift, 7);
      if (share < least) [least, best] = [share, shift];
    }
    shimmer.push(differing(now, last, best, 1));
    shifts.push(best);
  }
  if (!shifts.some((shift) => shift > 0)) throw new Error('the picture did not move');
  const percent = (share) => Math.round(share * 1000) / 10;
  return {
    blurredPercent: percent(blurred / inChart),
    shimmerPercent: percent(shimmer.reduce((a, b) => a + b, 0) / shimmer.length),
    shimmerWorstPercent: percent(Math.max(...shimmer)),
    shifts,
  };
}

const file = join(folder, 'results.json');
const results = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
if (does('download')) Object.assign(results, { download: await download() });
if (does('load')) Object.assign(results, { load: await load() });
if (does('sharp')) Object.assign(results, { sharp: await sharp() });
if (does('frames')) Object.assign(results, { frames: await frames() });
writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
server.close();
