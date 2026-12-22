import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { expect, it } from 'vitest';

import { libraryHolding } from '../../../scripts/test/library-files.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { libraryMatches } from '../src/index.js';
import { scanLibrary } from '../src/library-scan.js';

// Core #3417: every publish reads the whole library, in threads and with nothing saved between two checks.

const OWN = 'game-bytes';
const THEIRS = 'pack-bytes';
const PACK = 'kenney-mini-dungeon';
const WALL = `packs/${PACK}/2.0/extracted/Models/GLB format/wall.glb`;
const WALL_CARD = `packs/${PACK}/cards/wall.card.json`;
const CARD = `packs/${PACK}/cards/walls/copy.card.json`;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const library = () => libraryHolding(testTempDir('library-scan-'), THEIRS, 'free');
/** Whether the library holds the game's own file. The game ships the pack, so that one must be complete. */
const holdsOwn = async (root: string) =>
  (await libraryMatches(root, new Set([sha(OWN)]), new Set([OWN.length]), [], new Set([PACK]))).has(sha(OWN));

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
const edit = (root: string, path: string, change: (text: string) => string) =>
  write(root, path, change(readFileSync(join(root, path), 'utf8')));

it('notices a file changed to the same size and date, added or removed since the last check', async () => {
  const root = library();
  expect(await holdsOwn(root)).toBe(false);

  const { atime, mtime } = statSync(join(root, WALL));
  write(root, WALL, OWN);
  utimesSync(join(root, WALL), atime, mtime);
  expect(await holdsOwn(root)).toBe(true);
  write(root, WALL, THEIRS);
  expect(await holdsOwn(root)).toBe(false);

  const added = `packs/${PACK}/2.0/extracted/added.glb`;
  write(root, added, OWN);
  expect(await holdsOwn(root)).toBe(true);
  rmSync(join(root, added));
  expect(await holdsOwn(root)).toBe(false);

  rmSync(join(root, WALL));
  await expect(holdsOwn(root)).rejects.toThrow('ENOENT');
});

it.each([
  'previews/loose.webp',
  'previews/ab/thumb.webp',
  'private/previews/ab/thumb.webp',
  'bundles/all.zip',
  'derived/a/b/c/d.png',
  'inspiration/maps/originals/pack.json',
  'packs/uncatalogued/anything.txt',
])('finds the bytes at %s', async (path) => {
  const root = library();
  write(root, path, OWN);
  expect(await holdsOwn(root)).toBe(true);
});

it.each(['packs/link', `packs/${PACK}/2.0/extracted/Models/link`, 'previews/link', 'previews/ab/link'])(
  'refuses a link at %s, to a file or a folder',
  async (path) => {
    for (const target of ['catalog.json', 'packs']) {
      const root = library();
      mkdirSync(dirname(join(root, path)), { recursive: true });
      symlinkSync(join(root, target), join(root, path));
      await expect(holdsOwn(root)).rejects.toThrow('library contains a symbolic link');
    }
  },
);

it('finds bytes that only a card or a list of hashes names, as the card index reads them', async () => {
  const root = library();
  write(root, CARD, readFileSync(join(root, WALL_CARD), 'utf8').replaceAll(sha(THEIRS), sha(OWN)));
  expect(await holdsOwn(root)).toBe(true);
  edit(root, CARD, (card) => card.replaceAll('sha256:', '\\u0073ha256:'));
  expect(await holdsOwn(root)).toBe(true);

  // The index leaves out an invalid card, and a folder of cards with this mark.
  const valid = readFileSync(join(root, CARD), 'utf8');
  edit(root, CARD, (card) => card.replace('"status":"tagged"', '"status":"unknown"'));
  expect(await holdsOwn(root)).toBe(false);
  write(root, CARD, valid);
  write(root, `packs/${PACK}/cards/.indexignore`, '');
  expect(await holdsOwn(root)).toBe(false);

  write(root, 'lists/more.txt', `${sha(OWN)}  ${OWN.length}  not/on/this/host.png\n`);
  edit(root, `packs/${PACK}/collection.card.json`, (text) => {
    const card = JSON.parse(text) as { collection_info: Record<string, unknown> };
    card.collection_info.hash_manifest = 'lists/more.txt';
    return JSON.stringify(card);
  });
  expect(await holdsOwn(root)).toBe(true);
});

it('answers a request while it reads the library', async () => {
  const root = library();
  // One big file that takes no room on the disk, so that reading it takes much longer than a request.
  const size = 256 * 1024 * 1024;
  write(root, 'previews/big.webp', '');
  truncateSync(join(root, 'previews/big.webp'), size);
  const server = createServer((_, response) => response.end('ok'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const started = performance.now();
  try {
    const [read, answered] = await Promise.all([
      scanLibrary(root, new Set([sha(OWN)]), new Set([size])).then(() => performance.now() - started),
      sleep(20)
        .then(() => fetch(url))
        .then(() => performance.now() - started),
    ]);
    expect(answered).toBeLessThan(read / 2);
  } finally {
    server.close();
  }
});
