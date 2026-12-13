import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { PARITY_LIMITS, scoreParityFrame } from '../../../packages/gm-cli/dist/look/parity-parts.js';
import { image } from '../../../packages/gm-cli/dist/look/score.js';

const artboards = [
  { name: 'VoiceLiveFull', width: 390, height: 844 },
  { name: 'VoiceLiveFullLandscape', width: 844, height: 390 },
  { name: 'VoiceLiveFullDesktop', width: 1440, height: 900 },
];
const sourceCommit = '796b3e5db77243a58e6aa17e1ce33795268ec344';
const sourceFiles = [
  ...artboards.map(({ name }) => `project/${name}.dc.html`),
  'project/support.js',
  'project/glass.css',
  'project/chat.css',
  '_blob/1f72e615416034c1804c3659c388f6d7',
];
const selectors = {
  orb: ['.vl-orb', '[data-part="voice-orb"]'],
  timer: ['.vl-time', '[data-part="timer"]'],
  transcript: ['.vl-tx', '[data-part="transcript"]'],
  mute: ['[aria-label="Mute"]', '[data-part="mute"]'],
  end: ['[aria-label="End"]', '[data-part="end"]'],
  chat: ['[aria-label="Back to chat"]', '[data-part="chat"]'],
};

const [directory, liveEndpoint] = process.argv.slice(2);
if (!directory) {
  throw new Error('Usage: node apps/web/design-parity/capture-voice-live.mjs <output> [local Chromium CDP URL]');
}
const output = resolve(directory);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const fontCssUrl = new URL('./fonts/fonts.css', import.meta.url);
const fontCss = await readFile(fontCssUrl, 'utf8');
const offlineFonts = fontCss.replaceAll(
  /url\('\.(\/[^']+)'\)/g,
  (_, path) => `url('${new URL(`.${path}`, fontCssUrl)}')`,
);

async function unpackArtboards(scratch) {
  await Promise.all(['project', '_blob'].map((path) => mkdir(join(scratch, path))));
  for (const file of sourceFiles) {
    const path = `${sourceCommit}:docs/design/ux-canvas/${file}`;
    let bytes;
    try {
      bytes = execFileSync('git', ['show', path], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      throw new Error(`Could not read approved artboard resource ${path}. Fetch origin main first.`, { cause: error });
    }
    await writeFile(join(scratch, file), bytes);
  }
}

async function capture(scope, column, path) {
  const parts = {};
  for (const [name, selector] of Object.entries(selectors)) {
    const part = scope.locator(selector[column]);
    await part.waitFor({ state: 'visible', timeout: 5_000 });
    const box = await part.boundingBox();
    parts[name] = box && { x: box.x, y: box.y, w: box.width, h: box.height };
  }
  const png = await scope.page().screenshot({ path, scale: 'css', animations: 'disabled' });
  return { parts, png };
}

async function captureDesign(browser, project, artboard, path) {
  const { name, width, height } = artboard;
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ contentType: 'text/css', body: offlineFonts }),
    );
    await page.goto(pathToFileURL(join(project, `${name}.dc.html`)).href);
    const backdrop = page.locator('.vl-bg');
    await backdrop.evaluate((img) => img.decode());
    await page.evaluate(async () => document.fonts.ready.then(() => undefined));
    return await capture(page.locator('x-dc'), 0, path);
  } finally {
    await page.close();
  }
}

async function findLivePage(browser) {
  const pages = browser
    .contexts()
    .flatMap((context) => context.pages())
    .filter((page) => {
      const url = new URL(page.url());
      return /^\/g\/[^/]+\/?$/.test(url.pathname) && url.searchParams.get('mode') === 'edit';
    });
  const tabs = await Promise.all(
    pages.map(async (page) => {
      const dialog = page.getByRole('dialog', { name: 'Live voice', exact: true });
      const transcript = dialog.getByRole('log');
      const hasCreator = await transcript.locator('[data-speaker="user"]').count();
      const hasAgent = await transcript.locator('[data-speaker="assistant"]').count();
      return hasCreator && hasAgent && (await dialog.isVisible()) ? { page, dialog } : null;
    }),
  );
  const active = tabs.filter(Boolean);
  if (active.length !== 1)
    throw new Error('Open one signed-in Edit tab with an active VoiceLive call and both speakers visible.');
  return active[0];
}

async function writeSheet(design, live, { width, height }, path) {
  await sharp({ create: { width: width * 2, height, channels: 3, background: '#000' } })
    .composite([
      { input: design, left: 0, top: 0 },
      { input: live, left: width, top: 0 },
    ])
    .png()
    .toFile(path);
}

const scratch = await mkdtemp(join(tmpdir(), 'ogm-voice-live-artboards-'));
let designBrowser;
let liveBrowser;
let liveSession;
try {
  await unpackArtboards(scratch);
  await mkdir(output, { recursive: true });
  designBrowser = await chromium.launch({ args: ['--disable-gpu', '--allow-file-access-from-files'] });
  if (liveEndpoint) {
    const endpoint = new URL(liveEndpoint);
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1')
      throw new Error('Use a loopback Chromium CDP endpoint.');
    liveBrowser = await chromium.connectOverCDP(endpoint.href, { noDefaults: true, timeout: 5_000 });
  }
  const live = liveBrowser && (await findLivePage(liveBrowser));
  if (live) liveSession = await live.page.context().newCDPSession(live.page);
  const frames = [];
  for (const artboard of artboards) {
    const designPath = join(output, `${artboard.name}-design.png`);
    const design = await captureDesign(designBrowser, join(scratch, 'project'), artboard, designPath);
    if (!liveSession) {
      frames.push({ ...artboard, design: basename(designPath), parts: design.parts });
      continue;
    }
    const { width, height } = artboard;
    await liveSession.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const livePath = join(output, `${artboard.name}-app.png`);
    const actual = await capture(live.dialog, 1, livePath);
    const sheet = join(output, `${artboard.name}-comparison.png`);
    await writeSheet(design.png, actual.png, artboard, sheet);
    const assets = await Promise.all([image(design.png), image(actual.png)]);
    const score = scoreParityFrame(design.parts, actual.parts, ...assets);
    const parts = Object.fromEntries(
      Object.entries(score.parts).map(([name, { expected, actual, delta, image, error }]) => [
        name,
        {
          expected,
          actual,
          delta,
          layoutPass: Boolean(delta && Object.values(delta).every((value) => Math.abs(value) <= PARITY_LIMITS.pixels)),
          image,
          error,
        },
      ]),
    );
    frames.push({
      ...artboard,
      parts,
      layoutPass: Object.values(parts).every((part) => part.layoutPass),
      image: score.image,
      sheet: basename(sheet),
    });
  }
  const report = {
    sourceCommit,
    mode: liveSession ? 'signed-in Edit' : 'design only',
    comparison: 'Image scores are advisory. The app has live captions, a live timer and the actual game backdrop.',
    frames,
    layoutPass: liveSession ? frames.every((frame) => frame.layoutPass) : null,
  };
  await writeFile(join(output, 'parity.json'), `${JSON.stringify(report, null, 2)}\n`);
} finally {
  if (liveSession) await liveSession.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
  await Promise.allSettled([liveBrowser?.close(), designBrowser?.close()]);
  await rm(scratch, { recursive: true, force: true });
}
