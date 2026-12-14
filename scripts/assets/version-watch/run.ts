import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadEnv } from '../../../packages/config/dist/index.js';
import { inventory } from './inventory.ts';
import { checkPage, storeForUrl } from './stores/index.ts';
import { capturePage } from './screenshot.ts';
import { watch, type WatchState } from './watch.ts';

async function main() {
  const config = loadEnv('asset-watch', {
    OGM_ASSETS_ROOT: { kind: 'path' },
    OGM_DATA_DIR: { kind: 'path' },
    OGM_INTERNAL_TOKEN: { kind: 'secret' },
    OGM_ASSET_WATCH_TOKEN: { kind: 'secret' },
    OGM_API_PORT: { kind: 'port' },
  });
  const repo = resolve(import.meta.dirname, '../../..');
  const stateDir = join(config.OGM_DATA_DIR, 'asset-watch');
  const statePath = join(stateDir, 'state.json');
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  let state: WatchState = {};
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const packs = await inventory(
    join(config.OGM_ASSETS_ROOT, 'packs'),
    join(config.OGM_ASSETS_ROOT, 'bundles'),
    join(config.OGM_ASSETS_ROOT, 'inspiration'),
  );
  const ok = await watch(packs, state, {
    supports: (url) => storeForUrl(url) !== null,
    check: checkPage,
    async notify(pack, found, version, previous) {
      const screenshot = join(stateDir, `capture-${process.pid}.png`);
      try {
        await capturePage(pack.productUrl!, screenshot, repo);
        const image = await readFile(screenshot);
        const response = await fetch(`http://127.0.0.1:${config.OGM_API_PORT}/internal/asset-updates`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.OGM_INTERNAL_TOKEN}`,
            'x-ogm-service': 'asset-watch',
            'x-ogm-asset-watch-key': config.OGM_ASSET_WATCH_TOKEN,
          },
          body: JSON.stringify({
            packId: pack.id,
            title: pack.title.slice(0, 100),
            oldVersion: pack.ownedVersion ?? previous?.seen.version ?? previous?.seen.updated ?? '?',
            newVersion: version,
            text: found.text,
            url: pack.productUrl,
            screenshot: image.toString('base64'),
          }),
          signal: AbortSignal.timeout(30000),
        });
        if (!response.ok) throw new Error('notification rejected');
      } finally {
        await unlink(screenshot).catch(() => {});
      }
    },
    async save(next) {
      const temp = join(stateDir, `state-${process.pid}.tmp`);
      await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
      await rename(temp, statePath);
    },
    report: (id, status) => console.log(`${id}: ${status}`),
    delay: () => new Promise((resolve) => setTimeout(resolve, 2000)),
  });
  if (!ok) process.exitCode = 1;
}
main().catch((error: unknown) => {
  console.error(`asset-watch: ${error instanceof Error ? error.name : 'Error'}`);
  process.exitCode = 1;
});
