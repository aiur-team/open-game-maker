import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { storeForUrl } from './stores/index.ts';

/** Capture only the store origin and its image CDN; block other requests and downloads. */
export async function capturePage(url: string, output: string, repo: string): Promise<void> {
  const store = storeForUrl(url);
  if (!store) throw new Error('unsupported store URL');
  const origin = new URL(url).origin;
  const cdns: Partial<Record<typeof store, string[]>> = {
    itch: ['img.itch.zone', 'static.itch.io'],
    fab: ['media.fab.com', 'static.fab.com', 'cdn1.epicgames.com'],
    unity: ['unity-assetstorev2-prd.storage.googleapis.com'],
    synty: ['cdn.shopify.com'],
  };
  const require = createRequire(resolve(repo, 'packages/gm-verify/package.json'));
  const { chromium } = require('playwright') as typeof import('playwright');
  async function capture(software: boolean) {
    const browser = await chromium.launch({
      headless: true,
      args: software
        ? ['--use-angle=swiftshader', '--enable-gpu']
        : ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'],
    });
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        javaScriptEnabled: false,
        serviceWorkers: 'block',
        acceptDownloads: false,
      });
      await context.route('**/*', async (route) => {
        const target = new URL(route.request().url());
        if (
          (target.origin === origin ||
            (target.protocol === 'https:' && (cdns[store]?.includes(target.hostname) ?? false) && !target.port)) &&
          ['GET', 'HEAD'].includes(route.request().method())
        )
          await route.continue();
        else await route.abort();
      });
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (!response?.ok() || new URL(page.url()).origin !== origin) throw new Error('store page unavailable');
      await page.screenshot({
        path: output,
        type: 'png',
        fullPage: false,
        animations: 'disabled',
        timeout: software ? 90000 : 30000,
      });
      await context.close();
    } finally {
      await browser.close();
    }
  }
  try {
    await capture(false);
  } catch {
    await capture(true);
  }
}
