import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ readdir: vi.fn() }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  calls.readdir.mockImplementation(original.readdir);
  return { ...original, readdir: calls.readdir };
});

import { cardFileGroups, cardFiles } from '../src/build.js';

it('yields ordered pack groups without reading later packs ahead of the consumer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'card-groups-'));
  try {
    for (let i = 0; i < 33; i++) {
      const pack = `pack-${String(i).padStart(2, '0')}`;
      mkdirSync(join(root, 'packs', pack, 'cards'), { recursive: true });
      writeFileSync(join(root, 'packs', pack, 'cards', 'item.card.json'), '{}');
    }
    const groups = cardFileGroups(root);
    const first = await groups.next();
    expect(first.done).toBe(false);
    expect(first.value).toEqual([join(root, 'packs/pack-00/cards/item.card.json')]);
    expect(calls.readdir.mock.calls.some(([path]) => String(path).includes('pack-32'))).toBe(false);
    const streamed = [...first.value!];
    for await (const group of groups) streamed.push(...group);
    expect(streamed).toEqual(await cardFiles(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
