import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { expect, it } from 'vitest';

import { ZipReader } from '../src/assets-export/zip-read.js';
import { ZipWriter } from '../src/assets-export/zip-write.js';
import { gm, tempDir } from './helpers.js';
import { portableFixture } from './portable-export-fixture.js';

async function zipFiles(zip: ZipWriter, root: string, prefix = '') {
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = posix.join(prefix, entry.name);
    if (entry.isDirectory()) await zipFiles(zip, root, path);
    else await zip.addFile(path, join(root, path));
  }
}

it('unpacks and plays a Mini bundle over loopback using only its exported asset files', async () => {
  const { cwd } = await portableFixture();
  const bundle = join(cwd, 'bundle');
  const result = await gm(['export', '--profile', 'mini', '--out', bundle, '--json'], { cwd });
  expect(result.code, result.out.join('\n')).toBe(0);
  const archive = join(cwd, 'portable.zip');
  const zip = await ZipWriter.create(archive);
  await zipFiles(zip, bundle);
  await zip.close();

  const unpacked = tempDir('unpacked-portable-');
  const reader = await ZipReader.open(archive);
  try {
    for (const entry of reader.entries) {
      const path = join(unpacked, entry.name);
      await mkdir(dirname(path), { recursive: true });
      await pipeline(await reader.stream(entry), createWriteStream(path, { flags: 'wx' }));
    }
  } finally {
    await reader.close();
  }
  const files = await readdir(join(bundle, 'game/files'));
  expect(files).toHaveLength(1);
  const assetPath = `game/files/${files[0]}`;
  const assetBytes = await readFile(join(bundle, assetPath));
  // The test host supplies the canvas that the Mini runtime provides before loading game.js.
  await writeFile(
    join(unpacked, 'game/index.html'),
    `<!doctype html>
<canvas id="game" width="320" height="240"></canvas>
<button type="button" id="tick">Advance</button>
<script src="./fixture-host.js"></script><script src="./game.js"></script>
<script src="./fixture-controls.js"></script>`,
  );
  await writeFile(join(unpacked, 'game/fixture-host.js'), "globalThis.canvas = document.querySelector('#game');");
  await writeFile(
    join(unpacked, 'game/fixture-controls.js'),
    `
document.querySelector('#tick').onclick = () => globalThis.tick();
fetch(globalThis.state.marker).then(response => response.arrayBuffer()).then(bytes => {
  document.querySelector('#game').dataset.assetBytes = String(bytes.byteLength);
});`,
  );

  const { acquireSlot, launch, serveStatic } = await import('@ogm/gm-verify');
  const slot = await acquireSlot();
  const server = await serveStatic(unpacked);
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await launch(true);
    const page = await browser.newPage({ viewport: { width: 390, height: 300 } });
    const external: string[] = [];
    const errors: string[] = [];
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === new URL(server.url).origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    page.on('pageerror', (error) => errors.push(error.message));
    const marker = page.waitForResponse(new URL(assetPath, server.url).href);
    await page.goto(new URL('game/', server.url).href);
    await page.getByRole('button', { name: 'Advance' }).click();
    const canvas = page.locator('#game');
    expect(await (await marker).body()).toEqual(assetBytes);
    await expect.poll(() => canvas.getAttribute('data-asset-bytes')).toBe(String(assetBytes.length));
    const pixel = await canvas.evaluate((element: HTMLCanvasElement) =>
      Array.from(element.getContext('2d')!.getImageData(25, 105, 1, 1).data),
    );
    expect(pixel).toEqual([143, 220, 255, 255]);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  } finally {
    await browser?.close();
    await server.close();
    await slot.release();
  }
});
