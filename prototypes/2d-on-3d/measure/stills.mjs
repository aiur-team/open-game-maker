/*
 * The pictures in captures/: node prototypes/2d-on-3d/measure/stills.mjs <folder of build.mjs>. Needs ffmpeg for the clip.
 * Both games get the same pushes at the same steps, and every pair of frames is compared pixel by pixel.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '../../../apps/web/node_modules/@playwright/test/index.mjs';

const folder = resolve(process.argv[2] ?? 'missing');
const captures = fileURLToPath(new URL('../captures/', import.meta.url));
const frames = join(folder, `frames-${Date.now()}`);
mkdirSync(frames);
mkdirSync(captures, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  try {
    const body = readFileSync(join(folder, path.endsWith('/') ? `${path}index.html` : path));
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/html' }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async (address, screen) => {
  const page = await browser.newPage(screen);
  await page.goto(`http://127.0.0.1:${server.address().port}/${address}`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 60_000 });
  return page;
};
const SMALL = { viewport: { width: 640, height: 480 } };
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const reader = await browser.newPage({ viewport: { width: 1320, height: 560 } });
const data = (png) => `data:image/png;base64,${png.toString('base64')}`;

/** How many pixels are not the same in two screenshots, and by how much at most in one colour. */
const differ = (a, b) =>
  reader.evaluate(async (shots) => {
    const [one, two] = await Promise.all(
      shots.map(async (source) => {
        const bitmap = await createImageBitmap(await (await fetch(source)).blob());
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }),
    );
    let pixels = 0;
    let most = 0;
    for (let at = 0; at < one.length; at += 4) {
      const away = Math.max(...[0, 1, 2].map((c) => Math.abs(one[at + c] - two[at + c])));
      if (away) pixels++;
      most = Math.max(most, away);
    }
    return { pixels, most };
  }, [data(a), data(b)]);

const beside = async (name, left, right, width) => {
  await reader.setContent(`<style>body{margin:0;padding:16px;background:#fff;font:600 18px sans-serif;display:flex;gap:16px;width:max-content}
    figure{margin:0}img{display:block;width:${width}px;margin-top:8px;image-rendering:pixelated}</style>
    <figure>2D starter (Phaser)<img src="${data(left)}"></figure><figure>Same level on the 3D foundation<img src="${data(right)}"></figure>`);
  await reader.locator('img').nth(1).evaluate((image) => image.decode());
  await reader.locator('body').screenshot({ path: join(captures, name) });
};

/** Where the stick goes and when a jump comes, by step of a sixtieth of a second: up on the platform and on to the right. */
const move = (step) => (step < 20 ? 0 : 1);
const jumps = [76, 250];
const games = [await open('2d-test/?build=test', SMALL), await open('proof-test/?build=test', SMALL)];
const worst = { frames: 0, pixels: 0, most: 0 };
for (let step = 0; step < 360; step++) {
  const actions = { move: { x: move(step), y: 0 }, ...(jumps.includes(step) ? { jump: true } : {}) };
  for (const page of games)
    await page.evaluate((actions) => {
      window.__gm.inject({ playerIndex: 0, tick: 0, source: 'keyboard', actions });
      window.__gm.advanceTime(1000 / 60);
    }, actions);
  if (step % 2) continue;
  const shots = await Promise.all(games.map((page) => page.screenshot()));
  const { pixels, most } = await differ(...shots);
  worst.frames++;
  worst.pixels = Math.max(worst.pixels, pixels);
  worst.most = Math.max(worst.most, most);
  for (const [index, kind] of ['a', 'b'].entries())
    writeFileSync(join(frames, `${kind}-${String(step / 2).padStart(3, '0')}.png`), shots[index]);
  if (step === 90) await beside('same-moment.png', ...shots, 640);
}
console.log('largest difference between the two in one frame:', worst);

/* A small part of the chart on a phone, drawn large: every level pixel of it is 2 or 2.44 screen pixels wide. */
const close = [];
for (const kind of ['2d', 'proof']) {
  const page = await open(`${kind}-chart/?build=test`, PHONE);
  await page.evaluate(() => {
    window.__gm.inject({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { move: { x: 1, y: 0 } } });
    for (let step = 0; step < 200; step++) window.__gm.advanceTime(1000 / 60);
  });
  const box = await page.locator('canvas').boundingBox();
  const unit = box.width / 640;
  close.push(
    await page.screenshot({ clip: { x: box.x + 520 * unit, y: box.y + 88 * unit, width: 48 * unit, height: 32 * unit } }),
  );
}
await beside('phone-close-up.png', ...close, 640);

const turned = await open('proof-test/?build=test&turn=35', SMALL);
await turned.evaluate(() => window.__gm.advanceTime(1000 / 60));
await turned.screenshot({ path: join(captures, 'camera-turned.png') });
await browser.close();
server.close();

const clip = spawnSync(
  'ffmpeg',
  `-y -loglevel error -framerate 30 -i ${frames}/a-%03d.png -framerate 30 -i ${frames}/b-%03d.png -filter_complex [0]pad=iw+16:ih:color=white[l];[l][1]hstack -c:v libx264 -crf 24 -preset slow -pix_fmt yuv420p -movflags +faststart ${captures}side-by-side.mp4`.split(' '),
  { stdio: 'inherit' },
);
console.log(clip.status, readdirSync(captures));
