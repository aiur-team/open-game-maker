import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { ensureSocialImage, makeDisplayImages, socialImageEntry } from '../../src/builds/display-images.js';

const [W, H] = [1200, 630];
type Colour = { r: number; g: number; b: number; alpha?: number };
const ART: Colour = { r: 20, g: 40, b: 160 };
const YELLOW: Colour = { r: 250, g: 220, b: 40 };

const plain = (width: number, height: number, background: Colour) =>
  sharp({ create: { width, height, channels: 4, background: { alpha: 1, ...background } } })
    .png()
    .toBuffer();
/** A logo file with an empty edge, as game logos have. */
const logo = async (width: number, height: number, colour = YELLOW, edge = 40) =>
  sharp(await plain(width, height, colour))
    .extend({ top: edge, bottom: edge, left: edge, right: edge, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

async function build(file?: Buffer | string, manifest: object = {}, art?: Buffer) {
  const root = testTempDir('link-picture-');
  await mkdir(join(root, 'media'));
  await writeFile(join(root, 'media', 'thumbnail.png'), art ?? (await plain(W, H, ART)));
  if (file) await writeFile(join(root, 'media', 'logo.png'), file);
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({ ...(file ? { logo: 'media/logo.png' } : {}), ...manifest }),
  );
  return root;
}

async function picture(root: string) {
  const path = await ensureSocialImage(root);
  const bytes = await readFile(join(root, path!));
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([W, H]);
  return { path, bytes, data, at: (x: number, y: number) => [...data.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)] };
}

/** The box of the pixels that differ from the picture of the same art without a logo. */
async function logoBox(root: string) {
  const [shown, bare] = [await picture(root), await picture(await build())];
  let [left, top, right, bottom] = [W, H, -1, -1];
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1) {
      const red = (y * W + x) * 3;
      if (Math.abs(shown.data[red]! - bare.data[red]!) <= 60) continue;
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), y];
    }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

const near = (value: number, wanted: number) => expect(Math.abs(value - wanted)).toBeLessThanOrEqual(3);

it.each([
  ['an ordinary', 800, 400, 600, 300],
  ['a small', 80, 40, 600, 300],
  ['a very wide', 2000, 100, 600, 30],
  ['a very tall', 100, 1000, 52, 516],
])(
  'puts %s logo in the middle, unstretched, inside the square that some chat apps cut',
  async (_, w, h, width, height) => {
    const box = await logoBox(await build(await logo(w, h)));
    near(box.width, width);
    near(box.height, height);
    near(box.left, (W - width) / 2);
    near(box.top, (H - height) / 2);
  },
);

it('keeps the picture of the art alone without a logo, and when the art has the title in it', async () => {
  const bare = await picture(await build());
  const asBefore = await sharp(await plain(W, H, ART))
    .flatten({ background: '#282828' })
    .jpeg({ quality: 85 })
    .toBuffer();
  expect(bare.bytes.equals(asBefore)).toBe(true);
  expect((await picture(await build(await logo(800, 400), { logoInArt: true }))).path).toBe(bare.path);
});

it.each([
  ['broken', 'not a picture'],
  ['missing', undefined],
])('shows the art alone when the logo file is %s', async (_, file) => {
  const root = await build(file, { logo: 'media/logo.png' });
  expect((await picture(root)).path).toBe((await picture(await build())).path);
});

it('shows the art through an empty logo and through the holes of a logo', async () => {
  const empty = await build(await plain(400, 200, { r: 0, g: 0, b: 0, alpha: 0 }));
  expect((await picture(empty)).path).toBe((await picture(await build())).path);

  const ring = await sharp(await logo(600, 300))
    .composite([{ input: await plain(300, 150, YELLOW), gravity: 'centre', blend: 'dest-out' }])
    .png()
    .toBuffer();
  const shown = await picture(await build(ring));
  near(shown.at(W / 2, H / 2)[2]!, ART.b);
  expect(shown.at(W / 2 - 250, H / 2)[0]!).toBeGreaterThan(230);
});

it('puts a halo behind a logo only when the art hides it', async () => {
  const above = [W / 2, (H - 300) / 2 - 8] as const;
  const clear = await picture(await build(await logo(800, 400)));
  near(clear.at(...above)[2]!, ART.b);
  const hidden = await picture(await build(await logo(800, 400, { r: 30, g: 45, b: 150 })));
  expect(hidden.at(...above)[0]!).toBeGreaterThan(ART.r + 60);
  const pale = await plain(W, H, { r: 240, g: 240, b: 240 });
  const white = await picture(await build(await logo(800, 400, { r: 255, g: 255, b: 255 }), {}, pale));
  expect(white.at(...above)[0]!).toBeLessThan(180);
});

it('stays under 300 KB on art full of detail', async () => {
  const noise = Buffer.alloc(W * H * 3);
  let seed = 1;
  for (let at = 0; at < noise.length; at += 1) noise[at] = (seed = (seed * 48271) % 2147483647) % 110;
  const art = await sharp(noise, { raw: { width: W, height: H, channels: 3 } })
    .png()
    .toBuffer();
  expect((await picture(await build(undefined, {}, art))).bytes.length).toBeGreaterThan(300_000);
  expect((await picture(await build(await logo(800, 400), {}, art))).bytes.length).toBeLessThanOrEqual(300_000);
});

it('gives a published build a new address, and a new build the same one from the start', async () => {
  const root = await build(await logo(800, 400));
  const bare = await picture(await build());
  // A build from before: its sidecar names the picture of the art alone.
  await mkdir(join(root, 'media', 'ogm-variants'));
  await writeFile(join(root, bare.path!), bare.bytes);
  const old = {
    'media/thumbnail.png': { width: W, height: H, sources: { avif: [], webp: [], png: [] }, social: bare.path! },
  };
  await writeFile(join(root, '.ogm-display.json'), JSON.stringify({ images: old }));
  expect(socialImageEntry(old, false, (path) => path)).toEqual({});

  const { path, bytes } = await picture(root);
  expect(path).toBe(`media/ogm-variants/${createHash('sha256').update(bytes).digest('hex')}.jpg`);
  expect(path).not.toBe(bare.path);

  const images = await makeDisplayImages(root, 'media/logo.png');
  expect(socialImageEntry(images, false, (at) => at)).toEqual({ socialImageUrl: path });
  const other = await build(await logo(800, 400, { r: 250, g: 80, b: 40 }));
  expect((await picture(other)).path).not.toBe(path);
});

it('keeps the pictures of two games with the same art and different logos apart', async () => {
  const games = testTempDir('link-picture-games-');
  const [first, second] = [await build(await logo(800, 400)), await build(await logo(400, 800))];
  const [one, two] = [await ensureSocialImage(first, games), await ensureSocialImage(second, games)];
  expect(one).not.toBe(two);
  expect(one).toBe((await picture(await build(await logo(800, 400)))).path);
});

it('gives a release with new artwork a new address, also when the logo stays', async () => {
  const games = testTempDir('link-picture-games-');
  const mark = await logo(800, 400);
  const [before, after] = [await build(mark), await build(mark, {}, await plain(W, H, { r: 120, g: 20, b: 60 }))];
  expect(await ensureSocialImage(after, games)).not.toBe(await ensureSocialImage(before, games));
});
