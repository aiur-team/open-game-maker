import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { ensureSocialImage, makeDisplayImages } from '../../src/builds/display-images.js';

it('publishes sized and content-addressed images in all three formats', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-images-'));
  try {
    await mkdir(join(root, 'media'));
    await sharp({ create: { width: 700, height: 350, channels: 4, background: '#f00' } })
      .png()
      .toFile(join(root, 'media', 'thumbnail.png'));
    const images = await makeDisplayImages(root);
    expect(await makeDisplayImages(root)).toEqual(images);
    const image = images['media/thumbnail.png']!;
    expect([image.width, image.height]).toEqual([700, 350]);
    for (const format of ['avif', 'webp', 'png'] as const) {
      expect(image.sources[format].map(({ width }) => width)).toEqual([320, 640, 700]);
      for (const entry of image.sources[format]) {
        const bytes = await readFile(join(root, entry.path));
        expect(entry.path).toBe(`media/ogm-variants/${createHash('sha256').update(bytes).digest('hex')}.${format}`);
        const metadata = await sharp(bytes).metadata();
        expect(metadata.width).toBe(entry.width);
        expect(metadata.format).toBe(format === 'avif' ? 'heif' : format);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('generates variants for both declared loading images', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-loading-'));
  try {
    await mkdir(join(root, 'media'));
    for (const name of ['portrait.png', 'landscape.png'])
      await sharp({ create: { width: 320, height: 180, channels: 3, background: '#00f' } })
        .png()
        .toFile(join(root, 'media', name));
    const images = await makeDisplayImages(root, undefined, ['media/portrait.png', 'media/landscape.png']);
    for (const name of ['portrait.png', 'landscape.png'])
      expect(images[`media/${name}`]?.sources.avif[0]?.width).toBe(320);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('generates variants for declared slot paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-slots-'));
  try {
    await mkdir(join(root, 'media', 'tiles'), { recursive: true });
    await sharp({ create: { width: 400, height: 300, channels: 3, background: '#0f0' } })
      .png()
      .toFile(join(root, 'media', 'tiles', 'tile-portrait.png'));
    const images = await makeDisplayImages(root, undefined, [], ['media/tiles/tile-portrait.png']);
    expect(images['media/tiles/tile-portrait.png']?.sources.avif[0]?.path).toMatch(/[a-f0-9]{64}\.avif$/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// A publish answers before its pictures are ready, so a build (or an API test's games folder) can go in the meantime.
it('never brings back a build that was removed while its pictures were being read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-removed-'));
  try {
    await mkdir(join(root, 'media'));
    await writeFile(join(root, 'media', 'thumbnail.png'), 'read before the build is removed');
    vi.spyOn(Object.getPrototypeOf(sharp()) as sharp.Sharp, 'metadata').mockImplementationOnce(async () => {
      await rm(root, { recursive: true });
      return { width: 8, height: 8 } as sharp.Metadata;
    });
    await expect(makeDisplayImages(root)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(existsSync(root)).toBe(false);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

it('cuts a 1200x630 JPEG social preview from thumbnail.png without stretching', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-social-'));
  try {
    await mkdir(join(root, 'media'));
    // 1600x900 (16:9) with red top/bottom 100px bands and blue centre: a 1200x630 centre crop preserves aspect ratio
    // and crops 30px from top and bottom (keeping 70px red top/bottom in 1600x900 space -> ~52px at 1200px wide),
    // whereas a taller 1200x1200 square with a green middle stripe must keep its centre without squashing.
    const band = Buffer.alloc(1600 * 900 * 3);
    for (let y = 0; y < 900; y += 1) {
      const topOrBottom = y < 30 || y >= 870;
      for (let x = 0; x < 1600; x += 1) {
        const offset = (y * 1600 + x) * 3;
        band[offset] = topOrBottom ? 240 : 20;
        band[offset + 1] = topOrBottom ? 20 : 120;
        band[offset + 2] = topOrBottom ? 20 : 230;
      }
    }
    await sharp(band, { raw: { width: 1600, height: 900, channels: 3 } })
      .png()
      .toFile(join(root, 'media', 'thumbnail.png'));

    const images = await makeDisplayImages(root);
    const social = images['media/thumbnail.png']?.social;
    expect(social).toMatch(/^media\/ogm-variants\/[a-f0-9]{64}\.jpg$/u);
    const bytes = await readFile(join(root, social!));
    expect(social).toBe(`media/ogm-variants/${createHash('sha256').update(bytes).digest('hex')}.jpg`);
    const meta = await sharp(bytes).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1200, 630, 'jpeg']);
    // Top row of the cropped 1200x630 image must be blue (the 30px red top/bottom borders were cropped off, not squashed).
    const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]!).toBeLessThan(60);
    expect(data[2]!).toBeGreaterThan(180);
    // ensureSocialImage returns the same content-addressed file for builds without a sidecar too.
    expect(await ensureSocialImage(root)).toBe(social);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
