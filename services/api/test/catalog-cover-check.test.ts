import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { expect, it } from 'vitest';

import { showsArt } from '../src/catalog/cover-check.js';

/* Pictures of real packs that the app's own pages use. */
const art = (file: string) => fileURLToPath(new URL(`../../../apps/${file}`, import.meta.url));
const site = (name: string) => art(`site/public/factory/assets/${name}`);
const proto = (name: string) => art(`web/public/proto/art/${name}`);

it.each([
  ...['k2-bee.webp', 'k2-tower.webp', 'kk-knight.webp', 'kk-skeleton.webp', 'kk-sword_a.webp', 'px-demon.png'].map(
    site,
  ),
  ...['town.png', 'dungeon.png', 'pp-tiles.png', 'shmup-ships.png', 'ski.png', 'race-tree_large.png'].map(proto),
])('takes %s as a cover', async (file) => {
  expect(await showsArt(file)).toBe(true);
});

it.each(['space-enemyBlack3.png', 'space-meteorGrey_med1.png', 'space-bg.png', 'puz-particleStar.png'].map(proto))(
  'sees that %s shows no colour',
  async (file) => {
    expect(await showsArt(file)).toBe(false);
  },
);

it('refuses a pale shape on a pale ground, one shade, an empty picture and a file that is none', async () => {
  const flat = (background: string) => sharp({ create: { width: 128, height: 128, channels: 4, background } });
  const shape = await flat('#e6e4e0').resize(60, 60).png().toBuffer();
  const pale = flat('#f4f2ee').composite([{ input: shape }]);
  for (const picture of [pale, flat('#3060c0'), flat('#00000000')])
    expect(await showsArt(await picture.png().toBuffer())).toBe(false);
  expect(await showsArt(Buffer.from('no picture'))).toBe(false);
  expect(await showsArt({ identity: 'x', load: async () => sharp(site('px-knight.png')).toBuffer() })).toBe(true);
});
