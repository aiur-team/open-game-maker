#!/usr/bin/env node
// Capture one looping GIF and phone-friendly MP4 per pixelfx entry from the local gallery.
// Serve the repository root first: python3 -m http.server --bind 127.0.0.1 8792
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAndPublish, previewName } from './pixelfx-preview-plan.mjs';

const root = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const require = createRequire(join(root, 'packages/gm-verify/package.json'));
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const value = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args[at + 1];
};
const url = value('--url', 'http://127.0.0.1:8792/apps/web/title-town/tools/pixelfx-gallery.html');
const output = resolve(value('--out', 'pixelfx-previews'));
const secondsArg = value('--seconds', undefined);
const seconds = secondsArg === undefined ? null : Number(secondsArg);
if (seconds !== null && (!Number.isFinite(seconds) || seconds < 0.5 || seconds > 10)) {
  console.error('usage: pixelfx-previews.mjs [--url <gallery-url>] [--out <directory>] [--seconds 0.5..10]');
  process.exit(2);
}
execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  args: process.env.GM_VERIFY_SOFTWARE_GL === '1'
    ? ['--use-angle=swiftshader', '--enable-gpu']
    : ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
try {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__recordPixelfx === 'function' && window.__pixelfxIds().length > 0);
  const ids = await page.evaluate(() => window.__pixelfxIds());
  for (const [index, id] of ids.entries()) {
    const name = previewName(id);
    const temp = mkdtempSync(join(tmpdir(), 'ogm-pixelfx-'));
    try {
      const base64 = await page.evaluate(async ({ id: effectId, seconds: duration }) =>
        window.__recordPixelfx(effectId, duration), { id, seconds });
      const webm = join(temp, 'capture.webm');
      writeFileSync(webm, Buffer.from(base64, 'base64'));
      const mp4 = join(output, `${name}.mp4`);
      const gif = join(output, `${name}.gif`);
      encodeAndPublish(webm, mp4, gif);
      process.stdout.write(`${index + 1}/${ids.length} ${id}\n`);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  writeFileSync(join(output, 'index.json'), `${JSON.stringify({ source: new URL(url).pathname, count: ids.length, seconds, previews: ids.map(id => ({ id, gif: `${previewName(id)}.gif`, mp4: `${previewName(id)}.mp4` })) }, null, 2)}\n`);
} finally {
  await browser.close();
}
