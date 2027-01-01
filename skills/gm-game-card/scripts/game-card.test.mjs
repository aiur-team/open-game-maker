import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';

import { checkCardSet } from './check-card.mjs';
import { composeCardSet, renderPhoneReviewSheet } from './compose-card.mjs';
import { buildContactSheet } from './find-assets.mjs';
import { CARD_SIZES, loadSharp, readPngText } from './lib.mjs';
import { renderTiledMap } from './render-tiled.mjs';
import { trimLogo } from './trim-logo.mjs';

const FLIP_H = 0x80000000;
const FLIP_V = 0x40000000;
const FLIP_D = 0x20000000;

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gm-game-card-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeRgbaPng(filePath, width, height, paint) {
  const sharp = loadSharp();
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toFile(filePath);
}

async function pixelAt(filePath, x, y) {
  const sharp = loadSharp();
  const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

/** Build a synthetic 2-tile (8x4) pixel sheet: tile 1 has distinct corner colors, tile 2 is solid green. */
async function makeSyntheticTileset(filePath) {
  await writeRgbaPng(filePath, 8, 4, (x, y) => {
    if (x < 4) {
      // Tile 1 (4x4): TL=red, TR=blue, BL=yellow, BR=purple, rest=gray
      if (x === 0 && y === 0) return [255, 0, 0, 255];
      if (x === 3 && y === 0) return [0, 0, 255, 255];
      if (x === 0 && y === 3) return [255, 255, 0, 255];
      if (x === 3 && y === 3) return [180, 0, 220, 255];
      return [100, 100, 100, 255];
    }
    return [30, 160, 60, 255];
  });
}

function encodeZlibLayer(gids) {
  const buf = Buffer.alloc(gids.length * 4);
  for (let i = 0; i < gids.length; i += 1) buf.writeUInt32LE(gids[i] >>> 0, i * 4);
  return deflateSync(buf).toString('base64');
}

describe('render-tiled', () => {
  it('renders external .tsx + embedded tileset, CSV + base64/zlib layers, flips, and integer scale', async () => {
    await withTempDir(async (dir) => {
      await makeSyntheticTileset(path.join(dir, 'tiles.png'));
      await writeRgbaPng(path.join(dir, 'overlay.png'), 4, 4, (x, y) =>
        x === 1 && y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0],
      );
      await writeFile(
        path.join(dir, 'ground.tsx'),
        `<?xml version="1.0" encoding="UTF-8"?>
<tileset name="ground" tilewidth="4" tileheight="4" tilecount="2" columns="2">
  <image source="tiles.png" width="8" height="4"/>
</tileset>\n`,
      );
      // 4x2 map:
      // Row 0 (CSV): normal, FLIP_H, FLIP_V, FLIP_D|FLIP_H (90deg CW)
      // Row 1 (CSV): FLIP_D|FLIP_V (90deg CCW), FLIP_H|FLIP_V (180deg), FLIP_D, tile 2
      const row0 = [1, (1 | FLIP_H) >>> 0, (1 | FLIP_V) >>> 0, (1 | FLIP_D | FLIP_H) >>> 0];
      const row1 = [(1 | FLIP_D | FLIP_V) >>> 0, (1 | FLIP_H | FLIP_V) >>> 0, (1 | FLIP_D) >>> 0, 2];
      const overlayB64 = encodeZlibLayer([3, 0, 0, 0, 0, 0, 0, 0]);
      await writeFile(
        path.join(dir, 'level.tmx'),
        `<?xml version="1.0" encoding="UTF-8"?>
<map version="1.10" orientation="orthogonal" width="4" height="2" tilewidth="4" tileheight="4">
  <tileset firstgid="1" source="ground.tsx"/>
  <tileset firstgid="3" name="ov" tilewidth="4" tileheight="4" tilecount="1" columns="1">
    <image source="overlay.png" width="4" height="4"/>
  </tileset>
  <layer id="1" name="Ground" width="4" height="2">
    <data encoding="csv">${[...row0, ...row1].join(',')}</data>
  </layer>
  <group id="3" name="Effects">
    <layer id="2" name="Overlay" width="4" height="2">
      <data encoding="base64" compression="zlib">${overlayB64}</data>
    </layer>
  </group>
</map>\n`,
      );

      const out1 = path.join(dir, 'map-1x.png');
      const res1 = await renderTiledMap({ mapPath: path.join(dir, 'level.tmx'), outPath: out1, scale: 1 });
      assert.equal(res1.width, 16);
      assert.equal(res1.height, 8);
      assert.equal(res1.layersRendered, 2);
      assert.equal(res1.tilesetsLoaded, 2);

      // Normal tile (col 0, row 0): TL red, overlay white at (1,1)
      assert.deepEqual(await pixelAt(out1, 0, 0), [255, 0, 0, 255]);
      assert.deepEqual(await pixelAt(out1, 1, 1), [255, 255, 255, 255]);
      // FLIP_H (col 1, row 0): red moves from TL to TR (x=7, y=0)
      assert.deepEqual(await pixelAt(out1, 7, 0), [255, 0, 0, 255]);
      assert.deepEqual(await pixelAt(out1, 4, 0), [0, 0, 255, 255]);
      // FLIP_V (col 2, row 0): red moves from TL to BL (x=8, y=3)
      assert.deepEqual(await pixelAt(out1, 8, 3), [255, 0, 0, 255]);
      // FLIP_D | FLIP_H = 90deg CW (col 3, row 0): TL red -> TR (15,0), TR blue -> BR (15,3)
      assert.deepEqual(await pixelAt(out1, 15, 0), [255, 0, 0, 255]);
      assert.deepEqual(await pixelAt(out1, 15, 3), [0, 0, 255, 255]);
      // FLIP_D | FLIP_V = 90deg CCW (col 0, row 1): TL red -> BL (0,7), TR blue -> TL (0,4)
      assert.deepEqual(await pixelAt(out1, 0, 7), [255, 0, 0, 255]);
      assert.deepEqual(await pixelAt(out1, 0, 4), [0, 0, 255, 255]);
      // FLIP_H | FLIP_V = 180deg (col 1, row 1): TL red -> BR (7,7)
      assert.deepEqual(await pixelAt(out1, 7, 7), [255, 0, 0, 255]);
      // Tile 2 (col 3, row 1): solid green
      assert.deepEqual(await pixelAt(out1, 13, 5), [30, 160, 60, 255]);

      // Whole-number scale 3 produces exact 3x3 pixel blocks
      const out3 = path.join(dir, 'map-3x.png');
      const res3 = await renderTiledMap({ mapPath: path.join(dir, 'level.tmx'), outPath: out3, scale: 3 });
      assert.equal(res3.width, 48);
      assert.equal(res3.height, 24);
      assert.deepEqual(await pixelAt(out3, 0, 0), [255, 0, 0, 255]);
      assert.deepEqual(await pixelAt(out3, 2, 2), [255, 0, 0, 255]);

      await assert.rejects(() => renderTiledMap({ mapPath: path.join(dir, 'level.tmx'), outPath: out3, scale: 1.5 }));
      await assert.rejects(() => renderTiledMap({ mapPath: path.join(dir, 'level.tmx'), outPath: out3, scale: 0 }));
    });
  });
});

describe('trim-logo', () => {
  it('removes solid background, decontaminates halo, preserves interior holes, and trims tight', async () => {
    await withTempDir(async (dir) => {
      const rawPath = path.join(dir, 'raw-logo.png');
      // 40x30 white background, red hollow rectangle at x:10..29, y:8..21 with white interior hole x:15..24, y:12..17
      // and a 1px pinkish-white halo right outside it
      await writeRgbaPng(rawPath, 40, 30, (x, y) => {
        const inOuter = x >= 10 && x <= 29 && y >= 8 && y <= 21;
        const inHole = x >= 15 && x <= 24 && y >= 12 && y <= 17;
        const onHalo = !inOuter && x >= 9 && x <= 30 && y >= 7 && y <= 22;
        if (inOuter && !inHole) return [220, 30, 30, 255];
        if (inHole) return [255, 255, 255, 255];
        if (onHalo) return [248, 220, 220, 255];
        return [255, 255, 255, 255];
      });
      const outPath = path.join(dir, 'logo.png');
      const res = await trimLogo({ inPath: rawPath, outPath, tolerance: 30 });
      assert.deepEqual(res.removedBackground, [255, 255, 255]);
      assert.ok(res.width <= 22 && res.width >= 20, `expected trimmed width ~20, got ${res.width}`);
      assert.ok(res.height <= 16 && res.height >= 14, `expected trimmed height ~14, got ${res.height}`);
      // Interior white hole must stay opaque (flood-fill only enters from outside!)
      const center = await pixelAt(outPath, Math.floor(res.width / 2), Math.floor(res.height / 2));
      assert.deepEqual(center, [255, 255, 255, 255]);
      // Edge pixel of red ring must stay strong red, not washed out white halo
      const rim = await pixelAt(outPath, 2, 2);
      assert.ok(rim[0] >= 200 && rim[1] <= 50 && rim[3] === 255, `unexpected rim pixel ${rim}`);
    });
  });

  it('trims excess transparent padding without removing opaque art', async () => {
    await withTempDir(async (dir) => {
      const rawPath = path.join(dir, 'padded.png');
      await writeRgbaPng(rawPath, 32, 20, (x, y) =>
        x >= 6 && x <= 25 && y >= 4 && y <= 15 ? [250, 220, 60, 255] : [0, 0, 0, 0],
      );
      const outPath = path.join(dir, 'trimmed.png');
      const res = await trimLogo({ inPath: rawPath, outPath });
      assert.equal(res.removedBackground, null);
      assert.equal(res.width, 20);
      assert.equal(res.height, 12);
    });
  });
});

describe('find-assets', () => {
  it('discovers logos and maps, ignores node_modules, and builds a side-by-side contact sheet', async () => {
    await withTempDir(async (dir) => {
      const repo = path.join(dir, 'sample-game');
      await writeRgbaPng(path.join(repo, 'assets/brand/game-logo.png'), 64, 24, () => [240, 210, 40, 255]);
      await writeRgbaPng(path.join(repo, 'assets/ui/title-banner.png'), 80, 45, () => [40, 120, 210, 255]);
      await writeRgbaPng(path.join(repo, 'node_modules/ignored/logo.png'), 16, 16, () => [255, 0, 0, 255]);
      await makeSyntheticTileset(path.join(repo, 'maps/tiles.png'));
      await writeFile(
        path.join(repo, 'maps/overworld.tmx'),
        `<map orientation="orthogonal" width="2" height="1" tilewidth="4" tileheight="4">` +
          `<tileset firstgid="1" name="t" tilewidth="4" tileheight="4" tilecount="2" columns="2">` +
          `<image source="tiles.png" width="8" height="4"/></tileset>` +
          `<layer name="g" width="2" height="1"><data encoding="csv">1,2</data></layer></map>`,
      );
      await writeFile(path.join(repo, 'maps/dungeon.tmj'), '{"type":"map"}\n');

      const outPng = path.join(dir, 'sheet.png');
      const outJson = path.join(dir, 'assets.json');
      const summary = await buildContactSheet({ repoDir: repo, outPath: outPng, jsonPath: outJson });
      assert.equal(summary.logos.length, 2);
      assert.equal(summary.logos[0].path, 'assets/brand/game-logo.png');
      assert.equal(summary.maps.length, 2);
      assert.equal(summary.maps[0].path, 'maps/overworld.tmx');
      const meta = await loadSharp()(outPng).metadata();
      assert.ok(meta.width >= 480 && meta.height >= 200);
      const saved = JSON.parse(await readFile(outJson, 'utf8'));
      assert.equal(saved.logos.length, 2);
    });
  });
});

describe('compose-card and check-card', () => {
  it('writes every platform size, embeds AI metadata when generated, and passes all checks', async () => {
    await withTempDir(async (dir) => {
      const bgPath = path.join(dir, 'bg.png');
      const logoPath = path.join(dir, 'logo.png');
      // Dark navy calm background so bright gold logo has high contrast (> 10:1)
      await writeRgbaPng(bgPath, 320, 180, (x, y) => [16 + (x % 8), 24 + (y % 8), 44, 255]);
      // Transparent canvas with bold bright gold emblem
      await writeRgbaPng(logoPath, 96, 32, (x, y) =>
        x >= 6 && x < 90 && y >= 4 && y < 28 ? [252, 224, 90, 255] : [0, 0, 0, 0],
      );

      const cardDir = path.join(dir, 'card');
      const result = await composeCardSet({
        bgPath,
        logoPath,
        outDir: cardDir,
        pixelArt: true,
        meta: {
          generated: true,
          generation: { tool: 'gm-image-mock', model: 'synthetic-test' },
          sources: [
            { role: 'background', origin: 'synthetic-fixture', license: 'CC0-1.0', generated: true },
            { role: 'logo', origin: 'synthetic-fixture', license: 'CC0-1.0', generated: false },
          ],
        },
      });

      assert.equal(result.manifest.variants.length, CARD_SIZES.length);
      const sharp = loadSharp();
      for (const spec of CARD_SIZES) {
        const meta = await sharp(path.join(cardDir, spec.file)).metadata();
        assert.equal(meta.width, spec.width, `${spec.file} width`);
        assert.equal(meta.height, spec.height, `${spec.file} height`);
        assert.equal(meta.format, spec.format, `${spec.file} format`);
      }
      const pngMeta = readPngText(await readFile(path.join(cardDir, 'thumbnail.png')));
      assert.equal(pngMeta['OGM-Generated'], 'true');
      assert.equal(pngMeta['OGM-License'], 'CC0-1.0');

      const report = await checkCardSet({ dir: cardDir, publicCheck: true });
      assert.equal(report.ok, true, `expected pass, got: ${report.errors.join('; ')}`);

      // Phone review card with 3 choices
      const reviewPath = path.join(dir, 'phone-review.png');
      const thumb = path.join(cardDir, 'thumbnail.png');
      const review = await renderPhoneReviewSheet({ choices: [thumb, thumb, thumb], outPath: reviewPath });
      assert.equal(review.width, 390);
      assert.equal(review.height, 844);
      assert.equal(review.count, 3);
      await assert.rejects(() =>
        renderPhoneReviewSheet({ choices: [thumb, thumb, thumb, thumb], outPath: reviewPath }),
      );
    });
  });
});

describe('check-card failures', () => {
  it('catches blurred pixel art even when a separate logo is present', async () => {
    await withTempDir(async (dir) => {
      const bgPath = path.join(dir, 'tiles-bg.png');
      const logoPath = path.join(dir, 'logo.png');
      // 4px pixel-art tile pattern so blurring creates gradients inside every 2x2 block at tile edges
      await writeRgbaPng(bgPath, 200, 120, (x, y) =>
        (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? [20, 30, 50, 255] : [80, 160, 200, 255],
      );
      await writeRgbaPng(logoPath, 80, 28, (x, y) =>
        x >= 6 && x < 74 && y >= 4 && y < 24 ? [255, 240, 110, 255] : [0, 0, 0, 0],
      );
      const cardDir = path.join(dir, 'card');
      await composeCardSet({
        bgPath,
        logoPath,
        outDir: cardDir,
        pixelArt: true,
        meta: {
          generated: false,
          sources: [
            { role: 'background', origin: 'synthetic-fixture', license: 'CC0-1.0', generated: false },
            { role: 'logo', origin: 'synthetic-fixture', license: 'CC0-1.0', generated: false },
          ],
        },
      });
      const sharp = loadSharp();
      const smallest = path.join(cardDir, 'tile-phone-portrait.png');
      const blurred = await sharp(smallest).blur(1.2).png().toBuffer();
      await writeFile(smallest, blurred);

      const report = await checkCardSet({ dir: cardDir, publicCheck: true });
      assert.equal(report.ok, false);
      assert.match(report.errors.join('\n'), /appears blurred instead of hard-edged/u);
    });
  });

  it('catches stretching, fractional pixel-art steps, low contrast, missing licences, unmarked AI, and private leaks', async () => {
    await withTempDir(async (dir) => {
      const bgPath = path.join(dir, 'bg.png');
      const logoPath = path.join(dir, 'logo.png');
      // Very similar gray on gray so contrast fails (< 3:1)
      await writeRgbaPng(bgPath, 320, 180, () => [110, 110, 110, 255]);
      // Opaque logo (no transparent pixels!)
      await writeRgbaPng(logoPath, 96, 32, () => [130, 130, 130, 255]);

      const cardDir = path.join(dir, 'bad-card');
      const { manifestPath, manifest } = await composeCardSet({
        bgPath,
        logoPath,
        outDir: cardDir,
        pixelArt: true,
        meta: {
          generated: false,
          private: true,
          sources: [{ role: 'background', origin: 'assets-local/private/x.png', license: 'unknown', generated: true }],
        },
      });

      // Inject stretched scale and fractional pixel-art step into manifest
      manifest.variants[0].bgScaleX = 2;
      manifest.variants[0].bgScaleY = 1.5;
      manifest.variants[1].bgScaleX = 1.5;
      manifest.variants[1].bgScaleY = 1.5;
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

      const report = await checkCardSet({ dir: cardDir, publicCheck: true });
      assert.equal(report.ok, false);
      const joined = report.errors.join('\n');
      assert.match(joined, /background stretched/u);
      assert.match(joined, /not a whole number/u);
      assert.match(joined, /no transparent background/u);
      assert.match(joined, /logo contrast/u);
      assert.match(joined, /missing or unknown license/u);
      assert.match(joined, /manifest\.generated = true/u);
      assert.match(joined, /private/u);
    });
  });
});
