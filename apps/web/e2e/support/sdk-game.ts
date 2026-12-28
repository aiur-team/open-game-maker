import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { build } from 'esbuild';

const scripts = new Map<string, Promise<Buffer>>();
/** A game of `fixtures/` with the SDK, as a build ships it. */
function gameScript(name: string): Promise<Buffer> {
  const script =
    scripts.get(name) ??
    build({
      entryPoints: [fileURLToPath(new URL(`../fixtures/${name}.ts`, import.meta.url))],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      define: { __GM_BUILD__: '"test"' },
      write: false,
      ...JSON.parse(process.env.TMP3805 ?? '{}'),
    }).then(({ outputFiles }) => Buffer.from(outputFiles[0]!.contents));
  scripts.set(name, script);
  return script;
}

/** Serves `fixtures/<name>.ts` as the page of the running build. */
export async function serveSdkGame(page: Page, name: string): Promise<void> {
  const script = await gameScript(name);
  const asset = (type: string, body: string | Buffer) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
    body,
  });
  /* Headless browsers may stop animation frames in a cross-origin frame. */
  const clock = 'window.requestAnimationFrame = (step) => setTimeout(() => step(performance.now()), 16)';
  const html = `<script>${clock}</script><script type="module" src="./${name}.js"></script>`;
  const files = '**/api/v1/artifacts/bytes/game/**';
  await page.route(`${files}/index.html*`, (route) => route.fulfill(asset('text/html', html)));
  await page.route(`${files}/${name}.js`, (route) => route.fulfill(asset('text/javascript', script)));
}
