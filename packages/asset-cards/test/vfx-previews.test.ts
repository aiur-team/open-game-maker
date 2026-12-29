import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../scripts/build-vfx-previews.mjs', import.meta.url));

it('gives an effect sheet a moving preview and leaves art that has one alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vfx-previews-'));
  try {
    const pack = join(root, 'packs', 'ansimuz-explosion-pack-1');
    mkdirSync(join(pack, '1', 'extracted'), { recursive: true });
    mkdirSync(join(pack, 'cards'));
    writeFileSync(join(pack, 'pack.json'), JSON.stringify({ current: '1' }));
    const frame = (background: string) => sharp({ create: { width: 8, height: 8, channels: 4, background } });
    const sheet = { create: { width: 24, height: 8, channels: 4, background: 'red' } } as const;
    await sharp(sheet)
      .composite([{ input: await frame('blue').png().toBuffer(), left: 8, top: 0 }])
      .png()
      .toFile(join(pack, '1', 'extracted', 'boom.png'));
    const animation = { frames: [0, 1, 2], fps: 10, sheets: [{ path: 'boom.png', frame_w: 8, frame_h: 8, cols: 3 }] };
    const card = {
      id: 't1:ansimuz-explosion-pack-1/boom@1',
      title: 'boom',
      kind: 'sprite',
      source: { files: [{ path: 'boom.png', role: 'primary' }] },
      sprite: { animations: [animation] },
    };
    const own = { ...card, id: 't1:ansimuz-explosion-pack-1/own@1', previews: { thumb: 'own.png' } };
    const at = (name: string) => join(pack, 'cards', `${name}.card.json`);
    const read = (name: string) => JSON.parse(readFileSync(at(name), 'utf8')) as { previews?: { thumb: string } };
    writeFileSync(at('boom'), JSON.stringify(card));
    writeFileSync(at('own'), JSON.stringify(own));

    const run = (...flags: string[]) =>
      spawnSync(process.execPath, [SCRIPT, root, 'ansimuz-explosion-pack-1', ...flags], { encoding: 'utf8' });
    expect(run().stdout).toBe('ansimuz-explosion-pack-1: 1\n');
    expect(read('boom').previews).toBeUndefined();

    expect(run('--write').status).toBe(0);
    const { pages, width, delay } = await sharp(join(root, read('boom').previews!.thumb), {
      animated: true,
    }).metadata();
    expect({ pages, width, delay }).toEqual({ pages: 3, width: 192, delay: [100, 100, 100] });
    expect(read('own').previews?.thumb).toBe('own.png');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
