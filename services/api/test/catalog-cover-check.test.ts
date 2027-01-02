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

it('takes muted art, and an animation that begins with an empty frame', async () => {
  const muted = await sharp(proto('town.png')).modulate({ saturation: 0.25 }).png().toBuffer();
  expect(await showsArt(muted)).toBe(true);
  const size = { width: 64, height: 64, channels: 4 as const };
  const empty = await sharp({ create: { ...size, background: '#00000000' } })
    .png()
    .toBuffer();
  const knight = await sharp(site('px-knight.png')).resize(64, 64, { fit: 'contain' }).png().toBuffer();
  const animated = await sharp([empty, knight, knight], { join: { animated: true } })
    .webp({ lossless: true })
    .toBuffer();
  expect((await sharp(animated).metadata()).pages).toBeGreaterThan(1);
  expect(await showsArt(animated)).toBe(true);
});

it('looks at one picture at a time, and goes on after one that fails', async () => {
  let [open, most] = [0, 0];
  const slow = (fails: boolean) => ({
    identity: 'x',
    load: async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open -= 1;
      if (fails) throw new Error('gone');
      return sharp(site('px-knight.png')).toBuffer();
    },
  });
  expect(await Promise.all([slow(false), slow(true), slow(false)].map(showsArt))).toEqual([true, false, true]);
  expect(most).toBe(1);
});
