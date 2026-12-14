import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { buildIndex, labelOf, writeCollectionSheets, writeSheet } from '../src/index.js';
import { libraryCopy } from './helpers.js';

describe('writeSheet', () => {
  it('writes a labelled PNG grid, using a preview when it exists and grey otherwise', async () => {
    const root = libraryCopy();
    mkdirSync(join(root, 'previews/e0'), { recursive: true });
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ff0000' } })
      .webp()
      .toFile(join(root, 'previews/e0/e0b021c98b34a633-thumb.webp'));
    const index = await buildIndex(root);
    const cards = index.cards.filter((card) => card.id.startsWith('t1:kenney-mini-dungeon/'));
    const out = join(mkdtempSync(join(tmpdir(), 'sheet-')), 'sheet.png');

    expect(await writeSheet(root, cards, out)).toEqual({ cells: 2 });
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBeGreaterThan(meta.height ?? 0);

    const orcPixel = await sharp(out).extract({ left: 128, top: 128, width: 1, height: 1 }).raw().toBuffer();
    const wallPixel = await sharp(out)
      .extract({ left: 256 + 128, top: 128, width: 1, height: 1 })
      .raw()
      .toBuffer();
    // the red preview fills the orc cell (lossy webp, so allow a few levels); the wall has none and stays grey
    expect(orcPixel[0]).toBeGreaterThan(245);
    expect(Math.max(orcPixel[1], orcPixel[2])).toBeLessThan(10);
    expect([...wallPixel.subarray(0, 3)]).toEqual([128, 128, 128]);
  });

  it('labels cells with the id path segment', () => {
    expect(labelOf('t1:kenney-mini-dungeon/character-orc@2.0')).toBe('character-orc');
  });

  it('puts a visible AI badge on generated assets in a lineup', async () => {
    const root = libraryCopy();
    const index = await buildIndex(root);
    const card = index.cards.find((candidate) => candidate.id.startsWith('t1:kenney-mini-dungeon/'))!;
    const out = join(mkdtempSync(join(tmpdir(), 'sheet-ai-')), 'sheet.png');
    await writeSheet(root, [{ ...card, generation: { method: 'ai', tool: 'test generator' } }], out);
    const badgePixel = await sharp(out)
      .extract({ left: 246, top: 256 + 10, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect([...badgePixel.subarray(0, 3)]).toEqual([255, 207, 102]);
  });

  // Kevin 2026-11-26: item reviews come as one image per pack and type with every item numbered, so he approves a
  // collection and names exceptions by number; the legend is how a number gets back to a card id.
  it('writes one numbered image per pack and type, and a legend from number to id', async () => {
    const root = libraryCopy();
    const index = await buildIndex(root);
    const byId = (id: string) => index.cards.find((card) => card.id === id)!;
    const orc = byId('t1:kenney-mini-dungeon/character-orc@2.0');
    const wall = byId('t1:kenney-mini-dungeon/wall@2.0');
    const flame = byId('t1:kenney-particle-pack/flame-01@1.1');
    const dir = mkdtempSync(join(tmpdir(), 'collections-'));

    const { legend, groups } = await writeCollectionSheets(root, [orc, wall, flame], join(dir, 'items.png'));

    expect(groups.map(({ file, pack, type, items }) => ({ file, pack, type, items }))).toEqual([
      {
        file: join(dir, 'items-kenney-mini-dungeon-character.png'),
        pack: 'kenney-mini-dungeon',
        type: 'character',
        items: [{ n: 1, id: orc.id }],
      },
      {
        file: join(dir, 'items-kenney-mini-dungeon-kit.png'),
        pack: 'kenney-mini-dungeon',
        type: 'kit',
        items: [{ n: 1, id: wall.id }],
      },
      {
        file: join(dir, 'items-kenney-particle-pack-particle.png'),
        pack: 'kenney-particle-pack',
        type: 'particle',
        items: [{ n: 1, id: flame.id }],
      },
    ]);
    expect(JSON.parse(readFileSync(legend, 'utf8'))).toEqual({ groups });
    for (const group of groups) expect((await sharp(group.file).metadata()).format).toBe('png');
  });

  it('groups by pack only under a given type word, numbering each image from 1 with a visible badge', async () => {
    const root = libraryCopy();
    const index = await buildIndex(root);
    const cards = index.cards.filter((card) => card.id.startsWith('t1:kenney-mini-dungeon/'));
    const dir = mkdtempSync(join(tmpdir(), 'collections-type-'));

    const { groups } = await writeCollectionSheets(root, cards, join(dir, 'dungeon.png'), { type: 'Dungeon bits' });

    expect(groups).toHaveLength(1);
    expect(groups[0]!.file).toBe(join(dir, 'dungeon-kenney-mini-dungeon-dungeon-bits.png'));
    expect(groups[0]!.items.map((item) => item.n)).toEqual([1, 2]);
    expect(existsSync(join(dir, 'dungeon.png'))).toBe(false);
    // the number badge is dark over the grey placeholder of the first cell, below the 40 px header
    const badge = await sharp(groups[0]!.file)
      .extract({ left: 6, top: 40 + 6, width: 1, height: 1 })
      .raw()
      .toBuffer();
    const plain = await sharp(groups[0]!.file)
      .extract({ left: 128, top: 40 + 200, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect(badge[0]).toBeLessThan(40);
    expect(plain[0]).toBeGreaterThan(100);
  });
});
