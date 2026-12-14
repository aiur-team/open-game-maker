import { stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { libraryCopy } from './helpers.js';

const gate = vi.hoisted(() => ({ enabled: false, count: 0, release: () => {}, wait: Promise.resolve() }));
vi.mock('../src/index-json.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/index-json.js')>();
  return {
    ...actual,
    readIndexJson: async (path: string) => {
      const result = await actual.readIndexJson(path);
      if (gate.enabled) {
        if (++gate.count === 2) {
          gate.enabled = false;
          gate.release();
        }
        await gate.wait;
      }
      return result;
    },
    writeIndexJson: vi.fn(actual.writeIndexJson),
  };
});

it('keeps one concurrent replacement but rewrites after a later card touch', async () => {
  const { loadIndex, INDEX_PATH, isStale } = await import('../src/build.js');
  const { writeIndexJson } = await import('../src/index-json.js');
  const root = libraryCopy();
  await loadIndex(root);
  const card = join(root, 'packs/kenney-mini-dungeon/cards/wall.card.json');
  const past = new Date(Date.now() - 10_000);
  await utimes(join(root, INDEX_PATH), past, past);
  await utimes(card, new Date(), new Date());
  vi.mocked(writeIndexJson).mockClear();
  gate.count = 0;
  gate.wait = new Promise<void>((resolve) => {
    gate.release = resolve;
  });
  gate.enabled = true;
  const first = loadIndex(root).then(async (index) => ({ index, inode: (await stat(join(root, INDEX_PATH))).ino }));
  const second = loadIndex(root).then(async (index) => ({ index, inode: (await stat(join(root, INDEX_PATH))).ino }));
  const results = await Promise.all([first, second]);
  expect(writeIndexJson).toHaveBeenCalledTimes(1);
  expect(results[0].inode).toBe(results[1].inode);
  expect(results[0].index.built).toBe(results[1].index.built);
  const path = join(root, INDEX_PATH);
  await utimes(path, past, past);
  const before = await stat(path);
  await utimes(card, new Date(), new Date());
  await loadIndex(root);
  expect((await stat(path)).ino).not.toBe(before.ino);
  expect(await isStale(root)).toBe(false);
}, 60_000);

it('preserves an equivalent newer index written independently, but replaces an older one', async () => {
  const { buildIndex, writeIndex, INDEX_PATH } = await import('../src/build.js');
  const root = libraryCopy();
  const index = { ...(await buildIndex(root)), vocab: 'aaaa' };
  await writeIndex(root, index);
  const path = join(root, INDEX_PATH);
  const before = await stat(path);
  await writeIndex(root, { ...index, built: 'a different build time' }, Date.now() - 10_000);
  expect((await stat(path)).ino).toBe(before.ino);
  await writeIndex(root, { ...index, vocab: 'bbbb' }, Date.now() - 10_000);
  const different = await stat(path);
  expect(different.ino).not.toBe(before.ino);
  await writeIndex(root, index, Date.now() + 10_000);
  expect((await stat(path)).ino).not.toBe(different.ino);
}, 60_000);
