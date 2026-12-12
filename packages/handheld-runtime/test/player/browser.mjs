import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { log } from 'node:console';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

import { backdrop640, backdrop752, fontAtlas } from '../../js/player/render-data.ts';
import { gmMark640, gmMark752 } from '../../js/player/brand-data.ts';
import { stagePlayerFixture } from './fixture.mjs';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const bundle = await build({
  entryPoints: [file('browser-entry.ts')],
  write: false,
  bundle: true,
  format: 'iife',
  globalName: 'PlayerTwin',
});
const origin = 'http://127.0.0.1:43179';
const sharedImages = {
  '/backdrop640.png': Buffer.from(backdrop640, 'base64'),
  '/backdrop752.png': Buffer.from(backdrop752, 'base64'),
  '/fredoka.png': Buffer.from(fontAtlas, 'base64'),
  '/gm-mark640.png': Buffer.from(gmMark640, 'base64'),
  '/gm-mark752.png': Buffer.from(gmMark752, 'base64'),
};

function panelRgb565(data) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] >> 3;
    const g = data[i + 1] >> 2;
    const b = data[i + 2] >> 3;
    data[i] = (r << 3) | (r >> 2);
    data[i + 1] = (g << 2) | (g >> 4);
    data[i + 2] = (b << 3) | (b >> 2);
  }
}

// The fixture's fallback PNG is opaque. Use the same box average as the native icon loader.
function compactLogo(image) {
  const source = PNG.sync.read(image);
  const size = 16;
  if (source.width === size) return image;
  assert.equal(source.width, source.height);
  assert.equal(source.width % size, 0);
  const factor = source.width / size;
  const target = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sum = [0, 0, 0, 0];
      for (let dy = 0; dy < factor; dy += 1) {
        for (let dx = 0; dx < factor; dx += 1) {
          const index = ((y * factor + dy) * source.width + (x * factor + dx)) * 4;
          for (let channel = 0; channel < 4; channel += 1) sum[channel] += source.data[index + channel];
        }
      }
      target.data.set(
        sum.map((value) => Math.round(value / (factor * factor))),
        (y * size + x) * 4,
      );
    }
  }
  return PNG.sync.write(target);
}

async function readFixture(scratch, scenario) {
  const { root } = stagePlayerFixture(join(scratch, scenario), scenario);
  const files = {};
  const logoUrls = {};
  const images = { ...sharedImages };
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const inCard = relative(root, path);
    if (entry.name.endsWith('.json') || ['current', 'previous', 'game.js'].includes(entry.name))
      files[`/OGM/${inCard}`] = await readFile(path, 'utf8');
    if (inCard.startsWith('games/') && (entry.name === 'icon-32.png' || entry.name === 'icon.png')) {
      const slug = inCard.split('/')[1];
      const name = `${slug}.png`;
      logoUrls[slug] = name;
      images[`/${name}`] = compactLogo(await readFile(path));
    }
  }
  return { files, logoUrls, images };
}

const scratch = await mkdtemp(join(tmpdir(), 'ogm-player-browser-'));
let browser;
const evidence = process.env.OGM_PLAYER_EVIDENCE;
try {
  if (evidence) await mkdir(evidence, { recursive: true });
  const scenarios = await Promise.all(['library-ready', 'settings'].map((scenario) => readFixture(scratch, scenario)));
  browser = await chromium.launch({
    ...(process.env.OGM_PLAYER_CHROMIUM ? { executablePath: process.env.OGM_PLAYER_CHROMIUM } : {}),
    args: ['--disable-gpu', '--disable-accelerated-2d-canvas'],
  });
  for (const [width, height] of [
    [640, 480],
    [752, 560],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      for (const [index, scenario] of ['library-ready', 'settings'].entries()) {
        const { files, images, logoUrls } = scenarios[index];
        await page.route(`${origin}/**`, (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/')
            return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player twin</title>' });
          const body = images[path];
          return body ? route.fulfill({ contentType: 'image/png', body }) : route.fulfill({ status: 404 });
        });
        await page.goto(origin);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const capture = await page.evaluate((fixture) => globalThis.PlayerTwin.draw(fixture), {
          files,
          logoUrls,
          settings: scenario === 'settings',
          width,
          height,
        });
        await page.unroute(`${origin}/**`);
        const actual = PNG.sync.read(Buffer.from(capture, 'base64'));
        const native = PNG.sync.read(await readFile(file(`goldens/${scenario}-${width}x${height}.png`)));
        assert.deepEqual([actual.width, actual.height, native.width, native.height], [width, height, width, height]);
        panelRgb565(actual.data);
        if (evidence) {
          const comparison = new PNG({ width: width * 2, height });
          PNG.bitblt(native, comparison, 0, 0, width, height, 0, 0);
          PNG.bitblt(actual, comparison, 0, 0, width, height, width, 0);
          await writeFile(join(evidence, `${scenario}-${width}x${height}.png`), PNG.sync.write(comparison));
        }
        const differing = pixelmatch(actual.data, native.data, null, width, height, {
          threshold: 0.1,
          includeAA: true,
        });
        log(`${scenario} ${width}x${height}: ${differing} differing pixels vs native`);
        assert.equal(differing, 0, 'Browser Player and native replay should match at the Mini pixel threshold');
      }
    } finally {
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await rm(scratch, { force: true, recursive: true });
}
