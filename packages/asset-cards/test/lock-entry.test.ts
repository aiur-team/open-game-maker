import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildIndex } from '../src/index.js';
import { libraryLockEntry } from '../src/lock-entry.js';
import { libraryCopy } from './helpers.js';

const TRACK = 't1:kenney-music-loops/loops/night-patrol@1.1';
const ADDED = '2026-12-11';

function withTrack(root: string, bytes = 'night-patrol-bytes'): string {
  const file = join(root, 'packs/kenney-music-loops/1.1/extracted/Loops/night-patrol.ogg');
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, bytes);
  return createHash('sha256').update(bytes).digest('hex');
}

describe('libraryLockEntry', () => {
  it('builds the library entry gm assets use writes for a music card', async () => {
    const root = libraryCopy();
    const sha256 = withTrack(root);
    const result = await libraryLockEntry(root, await buildIndex(root), TRACK, ADDED);
    expect(result).toEqual({
      entry: {
        id: TRACK,
        path: 'Loops/night-patrol.ogg',
        sha256,
        source: 'library',
        license: 'CC0-1.0',
        rights: {
          uses: ['derive-layout', 'in-game', 'placeholder', 'style-reference', 'vision-input'],
          audience: 'public',
          redistribution: 'free',
          attribution: null,
        },
        credit: {
          pack: 'kenney-music-loops',
          title: 'Music Loops (Kenney)',
          licenseSource: 'License.txt',
          attribution: 'none required',
          source: { label: 'kenney' },
        },
        added: ADDED,
      },
    });
  });

  it('refuses a card whose library file is missing', async () => {
    const root = libraryCopy();
    const result = await libraryLockEntry(root, await buildIndex(root), TRACK, ADDED);
    expect(result).toMatchObject({ refusal: { rule: 'missing-file', id: TRACK } });
  });

  it('refuses unknown ids and quarantined cards', async () => {
    const root = libraryCopy();
    withTrack(root);
    const card = join(root, 'packs/kenney-music-loops/cards/night-patrol.card.json');
    writeFileSync(card, JSON.stringify({ ...JSON.parse(readFileSync(card, 'utf8')), status: 'quarantined' }));
    const index = await buildIndex(root);
    expect(await libraryLockEntry(root, index, TRACK, ADDED)).toMatchObject({ refusal: { rule: 'quarantined' } });
    expect(await libraryLockEntry(root, index, 't1:kenney-music-loops/loops/nope@1.1', ADDED)).toMatchObject({
      refusal: { rule: 'unknown-id' },
    });
  });
});
