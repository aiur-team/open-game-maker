import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ResolvedCard } from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { gltfIo, readyMeshopt } from '../src/commands/build/assets/gltf.js';
import { buildKit } from '../src/commands/build/assets/kit.js';
import { buildModel } from '../src/commands/build/assets/model.js';
import { imageStandIn } from '../src/library-app/image-stand-in.js';
import { modelStandIn } from '../src/library-app/model-stand-in.js';
import { audioStandIn } from '../src/library-app/stand-in.js';
import { tempDir } from './helpers.js';

const MARK = [255, 0, 200, 255];
const picture = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
async function pixels(image: Buffer | undefined) {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  return { at, size: [info.width, info.height] };
}

describe('the stand-in for an original that stays at the studio', () => {
  it('has the size of the picture and its preview in each frame, inside a marked border', async () => {
    const sheet = { frame_w: 20, frame_h: 10, cols: 3, rows: 2, spacing_px: 2, margin_px: 1 };
    const meta = { sprite: { drawn_view: 'side' as const, sheet } };
    const image = await imageStandIn({ width: 66, height: 24 }, await picture(8, 4, '#00ff00'), {
      path: 'a.png',
      meta,
    });
    const { at, size } = await pixels(image);
    expect(size).toEqual([66, 24]);
    for (const left of [1, 23, 45])
      for (const top of [1, 13]) {
        expect(at(left, top)).toEqual(MARK);
        expect(at(left + 19, top + 9)).toEqual(MARK);
        expect(at(left + 9, top + 4)).toEqual([0, 255, 0, 255]);
        expect(at(left + 4, top + 4)).toEqual(MARK);
      }
    /* Between the frames there is nothing, as in the sheet. */
    expect(at(21, 5)[3]).toBe(0);
  });

  it('shows the frames of a preview that is the whole sheet where the sheet has them', async () => {
    const meta = { sprite: { drawn_view: 'side' as const, sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 1 } } };
    const half = await picture(16, 16, '#0000ff');
    const whole = await sharp(await picture(32, 16, '#00ff00'))
      .composite([{ input: half, left: 16, top: 0 }])
      .png();
    const image = await imageStandIn({ width: 32, height: 16 }, await whole.toBuffer(), { path: 'a.png', meta });
    const { at } = await pixels(image);
    expect([at(5, 5), at(21, 5)]).toEqual([
      [0, 255, 0, 255],
      [0, 0, 255, 255],
    ]);
  });

  it('is a marked picture of the right size without a preview too', async () => {
    const { at, size } = await pixels(await imageStandIn({ width: 12, height: 9 }, undefined, { path: 'a.png' }));
    expect([size, at(0, 0), at(3, 2)]).toEqual([[12, 9], MARK, [0, 0, 0, 0]]);
  });
});

describe('the stand-in for a model or a sound', () => {
  it('has the bounds, joints and clips of a model, and still has them when the game is built', async () => {
    const card = {
      geometry: { bounds_m: { min: [-0.5, 0, -0.25], max: [0.5, 2, 0.25] } },
      rig: {
        attach_points: [
          { slot: 'hand-right', joint: 'arm-right' },
          { slot: 'head', joint: 'skull' },
          { slot: 'root', joint: 'hips' },
        ],
        clips: [
          { name: 'idle', duration_s: 1.5 },
          { name: 'walk', duration_s: 0.6 },
        ],
      },
    } as unknown as ResolvedCard;
    const source = join(tempDir(), 'orc.glb');
    writeFileSync(source, (await modelStandIn(card, await picture(8, 8, '#00ff00')))!);
    const entry = {
      id: 't1:pack/orc@1',
      path: 'orc.glb',
      license: 'CC0-1.0',
      rights: { uses: ['in-game'], audience: 'public', redistribution: 'none', attribution: null },
    } as unknown as LockEntry;
    const built = await buildModel({
      kind: 'model',
      cacheKind: 'model',
      slug: 'orc',
      items: [{ entry, source, standIn: true }],
      tiers: ['desktop', 'low'],
      recipe: {},
    });
    const asset = built.assets[entry.id]!;
    expect(asset.standIn).toBe(true);
    [1, 0.5, 2].forEach((side, axis) => expect(asset.bounds![axis]).toBeCloseTo(side));
    await readyMeshopt();
    for (const file of Object.values(asset.file)) {
      const model = (await gltfIo().readBinary(built.buffers[file!]!)).getRoot();
      const names = model.listNodes().map((node) => node.getName());
      expect(names).toEqual(expect.arrayContaining(['arm-right', 'skull', 'hips']));
      const clips = model.listAnimations().map((clip) => {
        const times = clip.listSamplers()[0]!.getInput()!;
        return [clip.getName(), Math.round(times.getMax([])[0]! * 100) / 100];
      });
      expect(clips).toEqual([
        ['idle', 1.5],
        ['walk', 0.6],
      ]);
      expect(model.listTextures()).toHaveLength(1);
    }
  });

  it('keeps its marks when small props are packed into one file', async () => {
    const geometry = { bounds_m: { min: [0, 0, 0], max: [1, 1, 1] } } as unknown as ResolvedCard['geometry'];
    const source = join(tempDir(), 'wall.glb');
    writeFileSync(source, (await modelStandIn({ geometry }, await picture(8, 8, '#00ff00')))!);
    const rights = { uses: ['in-game'], audience: 'public', redistribution: 'none', attribution: null };
    const entry = { id: 't1:pack/wall@1', path: 'wall.glb', license: 'CC0-1.0', rights } as unknown as LockEntry;
    const items = [{ entry, source, standIn: true as const }];
    const built = await buildKit({ kind: 'kit', cacheKind: 'model', slug: 'k', items, tiers: ['low'], recipe: {} });
    expect(built.assets[entry.id]).toMatchObject({ standIn: true, bounds: [1, 1, 1] });
    await readyMeshopt();
    const [mesh] = (await gltfIo().readBinary(Object.values(built.buffers)[0]!)).getRoot().listMeshes();
    /* The whole picture is on each side: its corners, not one texel for each triangle. */
    expect(mesh!.listPrimitives()[0]!.getAttribute('TEXCOORD_0')!.getMaxNormalized([])).toEqual([1, 1]);
  });

  it('has no model without a measured size', async () => {
    expect(await modelStandIn({}, undefined)).toBeUndefined();
  });

  it('is as long as the sound', async () => {
    const wav = audioStandIn(2.5);
    expect([wav.toString('latin1', 0, 4), wav.toString('latin1', 8, 12)]).toEqual(['RIFF', 'WAVE']);
    expect((wav.length - 44) / wav.readUInt32LE(28)).toBe(2.5);
    expect(wav.subarray(44).some((byte) => byte !== 0)).toBe(true);
  });
});
