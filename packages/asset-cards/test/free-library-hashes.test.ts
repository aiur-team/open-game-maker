import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { libraryHolding } from '../../../scripts/test/library-files.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { freeLibraryHashes } from '../src/index.js';

const button = 'made-up button';
const hash = createHash('sha256').update(button).digest('hex');
const library = (kind: 'free' | 'paid', status?: string) =>
  libraryHolding(testTempDir('free-library-'), button, kind, status);
const offered = async (root: string) => [...(await freeLibraryHashes(root, new Set([hash, 'f'.repeat(64)])))];

it('offers only bytes that the library itself gives away', async () => {
  expect(await offered(library('free'))).toEqual([hash]);
  expect(await offered(library('paid'))).toEqual([]);
  expect(await offered(libraryHolding(testTempDir('free-library-'), 'another file', 'free'))).toEqual([]);
});

it('does not offer bytes that a second card holds back', async () => {
  expect(await offered(libraryHolding(library('free'), button, 'paid'))).toEqual([]);
});

it.each(['quarantined', 'rejected'])('does not offer bytes of a %s card or collection', async (status) => {
  expect(await offered(library('free', status))).toEqual([]);
  const root = library('free');
  const collection = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
  writeFileSync(collection, JSON.stringify({ ...JSON.parse(readFileSync(collection, 'utf8')), status }));
  expect(await offered(root)).toEqual([]);
});

it('does not offer bytes on the blocklist, and refuses one it cannot read', async () => {
  const root = library('free');
  mkdirSync(join(root, 'private/blocklist'), { recursive: true });
  const blocklist = join(root, 'private/blocklist/redistribution-none.txt');
  writeFileSync(blocklist, `${hash}  ${button.length}  packs/paid/button.png\n`);
  expect(await offered(root)).toEqual([]);
  writeFileSync(blocklist, 'not a blocklist\n');
  await expect(offered(root)).rejects.toThrow('invalid library hash manifest');
});
