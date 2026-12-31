import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

async function image(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  await sharp({ create: { width: 1920, height: 1080, channels: 3, background: 'black' } })
    .png()
    .toFile(path);
}

// Two games stage private pictures in generated/public and serve only that folder: one names a logo and loading
// artwork, the other a logo alone.
it.each([
  ['a logo and loading artwork', { logo: 'media/logo.png', loading: { landscape: 'media/loading.png' } }],
  ['a logo alone', { logo: 'media/logo.png' }],
])('checks %s in generated/public, and fails for one missing there', async (_name, manifest) => {
  const root = tempDir();
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify(manifest));
  const names = ['logo', ...('loading' in manifest ? ['loading'] : [])];
  for (const name of names) await image(join(root, `generated/public/media/${name}.png`));
  expect((await gm(['check', 'images'], { cwd: root })).err).toEqual([]);

  for (const name of names) {
    // A copy left in public/ is not served, so it does not count.
    await image(join(root, `public/media/${name}.png`));
    rmSync(join(root, `generated/public/media/${name}.png`));
    const result = await gm(['check', 'images'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(new RegExp(`media/${name}\\.png: .*missing or unreadable`, 'u'));
  }
});
