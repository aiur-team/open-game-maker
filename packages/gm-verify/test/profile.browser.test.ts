import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { launch } from '../src/browser.js';
import { profileLaunchConfig } from '../src/profile/config.js';
import { PROFILE_REPORT, verifyProfile } from '../src/profile/run.js';
import { soloJourneySchema } from '../src/qa/journey.js';
import { profileManifest } from './profile-fixture.js';

function buildFixture(root: string, requestOutside = false) {
  const dist = join(root, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'mark.json'), '{"text":"Local marker loaded"}');
  writeFileSync(
    join(dist, 'dot.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="yellow"/></svg>',
  );
  writeFileSync(
    join(dist, 'canvas-dot.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="blue"/></svg>',
  );
  writeFileSync(
    join(dist, 'index.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orbit Console</title>
<link rel="icon" href="data:,">
<style>body { color: #fff; background: #246; font: 40px sans-serif; } h1 { font-size: 48px; }</style></head>
<body><h1>Orbit Console</h1><img width="8" height="8" src="./dot.svg" alt=""><p id="score"></p>
<p id="mode">Playing</p><p id="marker"></p><p id="mini"></p><script src="./game.js"></script></body></html>`,
  );
  writeFileSync(
    join(dist, 'game.js'),
    `const byId = (id) => document.getElementById(id);
const displayScore = () => byId('score').textContent = 'Score ' + (localStorage.score ?? 0);
const network = () => navigator.onLine ? 'Online' : 'Offline';
displayScore();
console.warn(network() + ' fixture boot');
if (window.fixtureMini) byId('mini').textContent = 'Mini prelude ran';
globalThis.fixtureAudio = new AudioContext().createBuffer(1, 1024, 22050);
globalThis.fixtureImage = new Image();
fixtureImage.onload = () => document.createElement('canvas').getContext('2d').drawImage(fixtureImage, 0, 0);
fixtureImage.src = './canvas-dot.svg';
let held = new Set();
let paused = false;
function poll() {
  const pad = navigator.getGamepads()[0];
  const down = new Set(pad?.buttons.flatMap((button, index) => button.pressed ? [index] : []) ?? []);
  if (down.has(9) && !held.has(9)) {
    paused = !paused;
    byId('mode').textContent = paused ? 'Paused' : 'Playing';
  }
  if (down.has(1) && !held.has(1) && !paused) {
    localStorage.score = String(Number(localStorage.score ?? 0) + 1);
    fetch('./mark.json').then((response) => response.json()).then(({text}) => {
      byId('marker').textContent = network() + ' ' + text;
      console.warn(network() + ' fixture marker');
      displayScore();
    });
  }
  held = down;
  requestAnimationFrame(poll);
}
requestAnimationFrame(poll);
${
  requestOutside
    ? "fetch('https://network.invalid/unbundled').catch(() => {}); new WebSocket('wss://network.invalid/subscription');"
    : ''
}
`,
  );
  return dist;
}

it('plays all eleven authored Deck steps in both network states and measures the installed game', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-profile-deck-'));
  const browser = await launch(true);
  try {
    const dist = buildFixture(root);
    const manifest = profileManifest();
    const outDir = join(root, 'report');
    const journey = soloJourneySchema.parse({
      name: 'profile-deck',
      profile: 'steam-deck',
      steps: [
        { do: 'expect', text: 'Orbit Console' },
        { do: 'pad', buttons: ['east'], holdMs: 250 },
        { do: 'expect', text: 'Local marker loaded' },
        { do: 'pad', buttons: ['start'], holdMs: 250 },
        { do: 'expect', text: 'Paused' },
        { do: 'pad', buttons: ['start'], holdMs: 250 },
        { do: 'expect', text: 'Playing' },
        { do: 'goto', url: '{url}' },
        { do: 'expect', text: 'Score 1' },
        { do: 'pad', buttons: ['east'], holdMs: 250 },
        { do: 'expect', text: 'Score 2' },
      ],
    });
    const report = await verifyProfile(browser, {
      dist,
      outDir,
      config: profileLaunchConfig('deck', manifest),
      journey,
      standalone: true,
      title: manifest.title,
      game: manifest.id,
    });
    expect(report.verdict, JSON.stringify(report.lanes)).toBe('pass');
    expect(report.controller.id).toContain('Vendor: 28de Product: 11ff');
    expect(report.peakBytes).toBeGreaterThan(0);
    expect(report.smallestGlyphPx).toBeGreaterThanOrEqual(9);
    expect(report.lanes.map((lane) => lane.network)).toEqual(['offline', 'online']);
    for (const lane of report.lanes) {
      expect(lane.steps.every((step) => step.ok && step.shot)).toBe(true);
      expect(lane.steps).toHaveLength(11);
      expect(lane.peak?.decodedImagesBytes).toBeGreaterThanOrEqual(512);
      expect(lane.peak?.decodedAudioBytes).toBeGreaterThanOrEqual(4096);
      const network = lane.network === 'offline' ? 'Offline' : 'Online';
      expect(lane.console).toContainEqual({ level: 'warning', text: network + ' fixture marker', count: 2 });
      expect(lane.console).toContainEqual({
        level: 'warning',
        text: network + ' fixture boot',
        count: lane.network === 'offline' ? 1 : 2,
      });
      const png = readFileSync(join(outDir, lane.still!));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 800]);
    }
    expect(JSON.parse(readFileSync(join(outDir, PROFILE_REPORT), 'utf8'))).toEqual(report);
  } finally {
    await browser.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('loads a Mini prelude before the game, and fails closed on an unbundled request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-profile-mini-'));
  const manifest = profileManifest();
  const config = profileLaunchConfig('mini', manifest);
  const browser = await launch(true, false, true, config.flags);
  try {
    const report = await verifyProfile(browser, {
      dist: buildFixture(root, true),
      outDir: join(root, 'report'),
      config,
      standalone: true,
      title: manifest.title,
      game: manifest.id,
      miniPrelude: 'window.fixtureMini = true;',
      journey: soloJourneySchema.parse({
        name: 'profile-mini',
        profile: 'miyoo-mini-flip',
        steps: [
          { do: 'expect', text: 'Mini prelude ran' },
          { do: 'pad', buttons: ['east'], holdMs: 350 },
          { do: 'expect', text: 'Offline Local marker loaded' },
        ],
      }),
    });
    expect(report.miniPrelude).toBe(true);
    expect(report.verdict).toBe('fail');
    expect(report.lanes.map((lane) => lane.viewport)).toEqual([
      { width: 752, height: 560 },
      { width: 640, height: 480 },
    ]);
    for (const lane of report.lanes) {
      expect(lane.booted).toBe(true);
      expect(lane.steps).toHaveLength(3);
      expect(lane.steps.every((step) => step.ok)).toBe(true);
      expect(lane.errors).toContain('blocked request outside the installed build: https://network.invalid');
      expect(lane.errors).toContain('blocked request outside the installed build: wss://network.invalid');
    }
  } finally {
    await browser.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('measures and drives a guarded Mini game through the host before and after an offline reload', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-profile-host-'));
  const manifest = profileManifest();
  if (manifest.portable && manifest.portable.kind !== 'rom') delete manifest.portable.budgets;
  const config = profileLaunchConfig('mini', manifest);
  const browser = await launch(true, false, true, config.flags);
  try {
    const dist = buildFixture(root);
    const prelude = await build({
      entryPoints: [fileURLToPath(new URL('../../sdk/src/mini/index.ts', import.meta.url))],
      bundle: true,
      format: 'iife',
      globalName: 'fixtureMini',
      write: false,
    });
    writeFileSync(
      join(dist, 'sprite.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGP4DwEMSh2h/8nBDFADyNJMHQPI1ThqwKgBowagYgBU0gkUvIfrXAAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    writeFileSync(
      join(dist, 'game.js'),
      `const host = new URL(document.referrer).origin;
const transmit = (port, id, t, payload) => port.postMessage(JSON.stringify({v:1,id,t,payload}));
const network = () => navigator.onLine ? 'Online' : 'Offline';
const canvas = document.createElement('canvas');
canvas.width = 320;
canvas.height = 240;
document.body.append(canvas);
const title = canvas.getContext('2d');
title.font = '40px sans-serif';
title.fillStyle = '#fff';
title.fillText('Orbit Console', 0, 48);
const realm = fixtureMini.installMiniRealm(canvas);
const context = realm.canvas.getContext('2d');
console.warn(network() + ' game frame boot');
if (window.__ogmPad) throw new Error('the host fake pad leaked into the game');
addEventListener('message', async (event) => {
  if (event.origin !== host || event.source !== parent || event.ports.length === 0) return;
  const incoming = JSON.parse(event.data);
  if (incoming.t !== 'hello') return;
  if (incoming.payload.tier !== 'mini') throw new Error('expected Mini host tier');
  const sprite = await realm.loadImage('sprite.png');
  context.drawImage(sprite, 40, 64);
  if ((window.__ogmProfileSample?.().decodedImagesBytes ?? 0) < 1024)
    throw new Error('the guarded game bitmap was not measured');
  const port = event.ports[0];
  let drewAction = false;
  port.onmessage = ({data}) => {
    const frame = JSON.parse(data);
    if (frame.t === 'input.frame' && frame.payload.actions.select === true && !drewAction) {
      drewAction = true;
      context.fillStyle = '#fff';
      context.fillRect(40, 96, 160, 120);
      console.warn(network() + ' game frame action');
    }
  };
  transmit(port, 'profile-ready', 'ready', {protocol: 1, marks: [], manifest: ${JSON.stringify(manifest)}});
});
parent.postMessage(JSON.stringify({v:1,id:'profile-hello',t:'hello',payload:{protocol:1}}), host);`,
    );
    const report = await verifyProfile(browser, {
      config,
      dist,
      outDir: join(root, 'report'),
      title: manifest.title,
      game: manifest.id,
      miniPrelude: prelude.outputFiles[0]!.text,
      journey: soloJourneySchema.parse({
        name: 'host-profile',
        steps: [
          { do: 'expect', pixels: 'nonblank', text: 'Orbit Console' },
          { do: 'pad', buttons: ['south'], holdMs: 350 },
          { do: 'expect', pixels: 'changed' },
          { do: 'goto', url: '{url}' },
          { do: 'expect', pixels: 'nonblank' },
          { do: 'pad', buttons: ['south'], holdMs: 350 },
          { do: 'expect', pixels: 'changed' },
        ],
      }),
    });
    expect(report.verdict, JSON.stringify(report.lanes)).toBe('pass');
    for (const lane of report.lanes) {
      expect(lane.network).toBe('offline');
      expect(lane.steps).toHaveLength(7);
      expect(lane.smallestGlyphPx).toBeGreaterThanOrEqual(16);
      expect(lane.console).toContainEqual({ level: 'warning', text: 'Offline game frame boot', count: 1 });
      expect(lane.console).toContainEqual({ level: 'warning', text: 'Offline game frame action', count: 2 });
    }
  } finally {
    await browser.close();
    rmSync(root, { recursive: true, force: true });
  }
});
