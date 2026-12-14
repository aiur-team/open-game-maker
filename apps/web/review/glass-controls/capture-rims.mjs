import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const [baseUrl, output] = process.argv.slice(2);
if (!baseUrl || !output) {
  throw new Error('Usage: node capture-rims.mjs <web-origin> <output-directory>');
}

const cases = {
  button: { selector: '[data-rim-specimen]', pseudo: '::after' },
  card: { selector: '[data-rim-specimen]', pseudo: '::before' },
  'tinted-card': { selector: '[data-rim-specimen]', pseudo: '::before' },
  modal: { selector: '.ogm-dialog', pseudo: '::before' },
  pause: { selector: '.mf-panel', pseudo: '::before' },
};
await mkdir(path.dirname(output), { recursive: true });
await mkdir(output);
const args =
  process.env.RIM_SOFTWARE === '1'
    ? ['--disable-gpu', '--disable-gpu-compositing', '--disable-software-rasterizer']
    : ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ headless: true, args });
try {
  // A different checkout's Vite server can otherwise produce a plausible, but stale, before/after pair.
  const sources = [
    'src/tokens.css',
    'src/glass-tokens.css',
    'src/components/Dialog.tsx',
    'src/components/Icon.tsx',
    'src/icons.ts',
    'src/components/glass/circle-button.css',
    'src/components/glass/glass.css',
    'src/components/glass/Glass.tsx',
    'src/components/glass/GlassDialog.tsx',
    'src/routes/admin/ui/ui-library.css',
    'src/features/game-menu/family/MenuPanel.tsx',
    'src/features/game-menu/family/PlayRoot.tsx',
    'src/features/game-menu/family/Sound.tsx',
    'src/features/game-menu/family/menu-family.css',
    'review/glass-controls/rims.html',
    'review/glass-controls/rims.tsx',
    'review/glass-controls/rims.css',
  ];
  const webRoot = fileURLToPath(new URL('../..', import.meta.url));
  const local = await Promise.all(sources.map((source) => readFile(path.join(webRoot, source), 'utf8')));
  const probe = await browser.newPage();
  let served;
  try {
    await probe.goto(new URL('/review/glass-controls/rims.html', baseUrl).href);
    served = await probe.evaluate(
      (paths) => Promise.all(paths.map(async (source) => (await import(/* @vite-ignore */ `/${source}?raw`)).default)),
      sources,
    );
  } finally {
    await probe.close();
  }
  const mismatch = sources.find((source, index) => local[index] !== served[index]);
  if (mismatch) throw new Error(`Vite source differs from this checkout: ${mismatch}`);
  const backdrops = {};
  const themedClipOrigins = {};
  for (const backdrop of ['dark', 'light']) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: backdrop,
      reducedMotion: 'reduce',
    });
    try {
      for (const [kind, { selector, pseudo }] of Object.entries(cases)) {
        const url = new URL('/review/glass-controls/rims.html', baseUrl);
        url.searchParams.set('kind', kind);
        url.searchParams.set('backdrop', backdrop);
        await page.goto(url.href, { waitUntil: 'networkidle' });
        const specimen = page.locator(selector);
        await specimen.waitFor({ state: 'visible' });
        if (!(backdrop in backdrops)) {
          const appearance = await page.evaluate(() => {
            const { backgroundColor, backgroundImage } = getComputedStyle(document.body);
            const { colorScheme } = getComputedStyle(document.documentElement);
            return { backgroundColor, backgroundImage, colorScheme };
          });
          const themed = appearance.backgroundImage !== 'none';
          if (themed && appearance.colorScheme !== backdrop) {
            throw new Error(`Expected ${backdrop} theme, browser computed ${appearance.colorScheme}`);
          }
          const mode = themed ? 'theme palette A' : 'flat backdrop';
          backdrops[backdrop] = { mode, ...appearance };
          console.log(`${backdrop}: ${mode}`);
        }
        const usesSharedRim = await specimen.evaluate((element, pseudoElement) => {
          const probe = document.createElement('span');
          probe.style.backgroundImage = 'var(--ogm-component-rim)';
          element.append(probe);
          const expected = getComputedStyle(probe).backgroundImage;
          probe.remove();
          return expected !== 'none' && getComputedStyle(element, pseudoElement).backgroundImage === expected;
        }, pseudo);
        if (!usesSharedRim && process.env.RIM_ALLOW_LEGACY !== '1') {
          throw new Error(`${backdrop} ${kind} does not resolve its rim background to the shared token`);
        }
        const box = await specimen.boundingBox();
        if (!box) throw new Error(`${backdrop} ${kind} has no visible bounds`);
        const left = Math.max(0, Math.floor(box.x - 8));
        const top = Math.max(0, Math.floor(box.y - 8));
        const right = Math.min(390, Math.ceil(box.x + box.width + 8));
        const bottom = Math.min(844, Math.ceil(box.y + box.height + 8));
        const name = `${backdrop}-${kind}`;
        if (backdrops[backdrop].backgroundImage !== 'none') {
          themedClipOrigins[name] = { x: left, y: top };
        }
        const capture = path.join(output, `${name}-2x.png`);
        await page.screenshot({
          path: capture,
          clip: { x: left, y: top, width: right - left, height: bottom - top },
          animations: 'disabled',
        });
        const { width, height } = await sharp(capture).metadata();
        await sharp(capture)
          .resize(width / 2, height / 2, { kernel: 'lanczos3' })
          .png()
          .toFile(path.join(output, `${name}.png`));
        console.log(
          `${name}: ${box.width} x ${box.height} CSS px; ${usesSharedRim ? 'shared rim background resolved' : 'legacy rim'}`,
        );
      }
    } finally {
      await page.close();
    }
  }
  await writeFile(
    path.join(output, 'manifest.json'),
    JSON.stringify(
      {
        backdrops,
        themedClipOrigins,
        sources: Object.fromEntries(
          sources.map((source, index) => [source, createHash('sha256').update(local[index]).digest('hex')]),
        ),
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await browser.close();
}
