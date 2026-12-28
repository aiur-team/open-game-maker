import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { validateCard } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { buildPackIndex, packCardFiles } from '../src/build.js';
import { findCards } from '../src/find-cards.js';
import { FIXTURE } from './helpers.js';

vi.mock('@ogm/contracts', async (original) => {
  const contracts = await original<typeof import('@ogm/contracts')>();
  return { ...contracts, validateCard: vi.fn(contracts.validateCard) };
});

it('finds cards as the whole pack has them, without checking the rest of the pack', async () => {
  const root = testTempDir('find-cards-');
  cpSync(FIXTURE, root, { recursive: true });
  const folder = join(root, 'packs/kenney-mini-dungeon/cards');
  const wall = readFileSync(join(folder, 'wall.card.json'), 'utf8');
  for (let at = 0; at < 100; at++)
    writeFileSync(join(folder, `wall-${at}.card.json`), wall.replace('/wall@', `/wall-${at}@`));
  writeFileSync(join(folder, 'wall-7-again.card.json'), wall.replace('/wall@', '/wall-7@').replace('Wall', 'Second'));
  writeFileSync(join(folder, 'wall-8.card.json'), '{ "id": "t1:kenney-mini-dungeon/wall-8@2.0"');

  const whole = await buildPackIndex(root, ['kenney-mini-dungeon'], { includeInspiration: true });
  vi.mocked(validateCard).mockClear();
  const find = await findCards(root, await packCardFiles(root, ['kenney-mini-dungeon']));
  const counts = [];
  for (const name of ['character-orc', 'wall-6', 'wall-7', 'wall-8', 'missing']) {
    const id = `t1:kenney-mini-dungeon/${name}@2.0`;
    const [found, expected] = [await find([id]), whole].map(({ cards }) => cards.filter((card) => card.id === id));
    expect(found).toEqual(expected);
    counts.push(found!.length);
    expect((await find([id])).collections).toEqual(whole.collections);
  }
  expect(counts).toEqual([1, 1, 2, 0, 0]);
  expect(vi.mocked(validateCard).mock.calls.length).toBeLessThan(20);
});
