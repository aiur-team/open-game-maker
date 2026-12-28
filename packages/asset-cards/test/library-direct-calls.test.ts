import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { parseCardFiles } from '../src/build.js';
import { findCards } from '../src/find-cards.js';
import { validateCatalogue } from '../src/vendored-inventory.js';
import { FIXTURE } from './helpers.js';

const direct = vi.hoisted(() => ({ calls: 0 }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const counted =
    <T extends unknown[], R>(call: (...args: T) => R) =>
    (...args: T) => {
      direct.calls++;
      return call(...args);
    };
  return { ...fs, lstatSync: counted(fs.lstatSync as never), readFileSync: counted(fs.readFileSync as never) };
});

/** The most direct file calls that ran without giving anything else in the process a turn. */
async function mostInOneGo(work: () => Promise<unknown>): Promise<{ most: number; calls: number }> {
  let [most, calls, done] = [0, 0, false];
  direct.calls = 0;
  const turn = () => {
    most = Math.max(most, direct.calls);
    calls += direct.calls;
    direct.calls = 0;
    if (!done) setImmediate(turn);
  };
  setImmediate(turn);
  await work();
  done = true;
  turn();
  return { most, calls };
}

it('gives other work a turn while it reads the cards of a large pack', async () => {
  const root = testTempDir('many-cards-');
  const card = readFileSync(join(FIXTURE, 'packs/kenney-mini-dungeon/cards/wall.card.json'));
  mkdirSync(join(root, 'packs/large/cards'), { recursive: true });
  const cards = Array.from({ length: 200 }, (_, at) => join(root, `packs/large/cards/${at}.card.json`));
  for (const path of cards) writeFileSync(path, card);
  for (const read of [() => parseCardFiles(root, cards), () => findCards(root, cards)]) {
    const { most, calls } = await mostInOneGo(read);
    expect(calls).toBeGreaterThanOrEqual(cards.length);
    expect(most).toBeLessThan(10);
  }
});

it('gives other work a turn while it checks that a large pack is complete', async () => {
  const root = testTempDir('large-pack-');
  const names = Array.from({ length: 1000 }, (_, at) => `art/${at}.png`);
  mkdirSync(join(root, 'packs/large/1/extracted/art'), { recursive: true });
  for (const name of names) writeFileSync(join(root, 'packs/large/1/extracted', name), '');
  const lines = names.map((name) => `${'0'.repeat(64)}  0  ${name}\n`);
  writeFileSync(join(root, 'packs/large/1/hash-manifest.txt'), lines.join(''));
  const versions = { '1': { extracted_files: names.length } };
  writeFileSync(join(root, 'packs/large/pack.json'), JSON.stringify({ id: 'large', current: '1', versions }));
  const packs = [{ id: 'large', version: '1', files: names.length }];
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs, inspiration: [] }));

  const { most, calls } = await mostInOneGo(() => validateCatalogue(root));
  expect(calls).toBe(3 * names.length);
  expect(most).toBeLessThan(10);
});
