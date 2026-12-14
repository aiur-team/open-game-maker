// Measure one exported scene in the viewer under a phone profile.
// node measure.mjs <scene-dir> <scene.glb> [--cpu 4] [--net 4g] [--seconds 15] [--video <dir>] [--dpr 2] [--mat basic] [--shot <png>]
// Serves this folder, three.js and <scene-dir> on 127.0.0.1, opens the viewer with ?tour (iPhone 13, CPU throttle),
// prints one JSON line: load marks, bytes, draw calls, triangles, frame times, JS heap and the WebGL renderer.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.NT_NODE_MODULES ?? import.meta.url);
const { chromium, devices } = require('playwright');
const threeRoot = dirname(dirname(require.resolve('three'))); /* three does not export package.json */

const [sceneDir, sceneFile, ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const cpu = Number(flag('cpu', '4'));
const net = flag('net', 'none');
const seconds = Number(flag('seconds', '15'));
const videoDir = flag('video');
const dpr = flag('dpr', '2');
const mat = flag('mat', 'pbr');
const shot = flag('shot');
const here = dirname(fileURLToPath(import.meta.url));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm' };
let served = 0;
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const [root, rel] = path.startsWith('/three/')
    ? [threeRoot, path.slice(7)]
    : path.startsWith('/scene/')
      ? [resolve(sceneDir), path.slice(7)]
      : [here, path === '/' ? 'index.html' : path.slice(1)];
  const file = join(root, rel);
  try {
    if (!file.startsWith(root) || !statSync(file).isFile()) throw new Error('missing');
  } catch {
    res.writeHead(404).end();
    return;
  }
  served += statSync(file).size;
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

const browser = await chromium.launch({ args: ['--use-angle=vulkan', '--ignore-gpu-blocklist', '--enable-gpu'] /* the NUC's Intel UHD 630 via Vulkan; gl-egl falls back to SwiftShader */ });
const context = await browser.newContext({
  ...devices['iPhone 13'],
  ...(videoDir ? { recordVideo: { dir: videoDir, size: devices['iPhone 13'].viewport } } : {}),
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
if (net === '4g') {
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 100,
    downloadThroughput: (10 * 1024 * 1024) / 8,
    uploadThroughput: (2 * 1024 * 1024) / 8,
  });
}
const t0 = Date.now();
await page.goto(`http://127.0.0.1:${port}/?tour=1&dpr=${dpr}&mat=${mat}&scene=${encodeURIComponent(sceneFile)}`);
await page.waitForFunction(() => window.__nt?.ready, null, { timeout: 600_000, polling: 250 });
const readyMs = Date.now() - t0;
await page.waitForTimeout(2000);
await page.evaluate(() => {
  window.__nt.frameTimes.length = 0;
  if (window.__nt.gpuMs) window.__nt.gpuMs.length = 0;
});
await page.waitForTimeout(seconds * 1000);
const result = await page.evaluate(() => {
  const gl = document.querySelector('canvas').getContext('webgl2');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const ft = [...window.__nt.frameTimes].sort((a, b) => a - b);
  const q = (p) => Math.round(ft[Math.min(ft.length - 1, Math.floor(ft.length * p))] * 10) / 10;
  const g = window.__nt.gpuMs ? [...window.__nt.gpuMs].sort((a, b) => a - b) : [];
  const gq = (p) => (g.length ? Math.round(g[Math.min(g.length - 1, Math.floor(g.length * p))] * 10) / 10 : null);
  return {
    gpuMs: { samples: g.length, p50: gq(0.5), p95: gq(0.95) },
    marks: window.__nt.marks,
    bounds: window.__nt.bounds,
    stats: window.__nt.stats,
    frames: ft.length,
    frameMs: { p50: q(0.5), p95: q(0.95), max: q(1) },
    heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null,
    gl: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
});
if (shot) await page.screenshot({ path: shot });
result.fps = Math.round((result.frames / seconds) * 10) / 10;
await context.close();
await browser.close();
server.close();
console.log(JSON.stringify({ scene: sceneFile, cpu, net, dpr, mat, readyMs, downloadMB: +(served / 1e6).toFixed(2), ...result, errors }));
