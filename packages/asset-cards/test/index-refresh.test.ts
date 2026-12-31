import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { INDEX_PATH, buildIndex, loadIdIndex, loadIndex, writeIndex, type CardIndex } from '../src/index.js';
import { ID_INDEX_PATH, readPublishedCards } from '../src/id-index.js';
import { libraryCopy } from './helpers.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const ORC_FILE = 'packs/kenney-mini-dungeon/cards/character-orc.card.json';
const TILE_FILE = 'packs/kenney-tiny-dungeon/cards/tiles/tile-0097.card.json';
const TILE = 't1:kenney-tiny-dungeon/tiles/tile-0097@1.0';
const COLLECTION_FILE = 'packs/kenney-mini-dungeon/collection.card.json';

/** The fixture plus a sound set in its own pack, every file dated well before any index is written. */
function library(): string {
  const root = libraryCopy();
  const cards = join(root, 'sets/fantasy/cards');
  mkdirSync(cards, { recursive: true });
  const variation = {
    id: 'hit-01',
    pack_id: 'test',
    pack_title: 'Test',
    pack_version: '1',
    source_path: 'hit.wav',
    collection_card: null,
    license: 'CC0-1.0',
    rights_uses: ['in-game'],
    sha256: `sha256:${'a'.repeat(64)}`,
    bytes: 1,
    audio: { channels: 1, codec: 'pcm', duration_seconds: 1, sample_rate: 48000 },
    audition: { status: 'pending-operator' },
  };
  writeFileSync(
    join(cards, 'hit.card.json'),
    JSON.stringify({
      schema: 'ogm.sound-set-card/1.0',
      id: 'fantasy/hit',
      set_id: 'fantasy',
      category_id: 'hit',
      title: 'Hit',
      intent: 'A hit',
      variation_count: 1,
      preview: {
        path: 'previews/hit.mp3',
        order: ['hit-01'],
        excerpt_seconds: 1,
        gap_seconds: 0,
        audition: { status: 'pending-operator' },
      },
      variations: [variation],
      provenance: {},
    }),
  );
  // A fast machine copies, indexes and edits within one file-time tick; backdating keeps every later change visible.
  const past = new Date(Date.now() - 3_600_000);
  for (const entry of readdirSync(root, { recursive: true })) utimesSync(join(root, entry.toString()), past, past);
  utimesSync(root, past, past);
  return root;
}

/**
 * Edit a card file in place, as a writer would after the index was written. Dated just after the index and safely
 * before a refresh samples the library, so the refreshed index is newer than the edit.
 */
async function edit(root: string, path: string, change: (card: Record<string, unknown>) => void): Promise<void> {
  const card = JSON.parse(readFileSync(join(root, path), 'utf8')) as Record<string, unknown>;
  change(card);
  writeFileSync(join(root, path), JSON.stringify(card));
  const after = new Date(statSync(join(root, INDEX_PATH)).mtimeMs + 1);
  utimesSync(join(root, path), after, after);
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/** Overwrite a file in place but keep its old time: only a reader that re-reads it can see the damage. */
function damageUnnoticed(root: string, path: string): () => void {
  const file = join(root, path);
  const { atime, mtime } = statSync(file);
  const original = readFileSync(file);
  writeFileSync(file, '{"damaged":');
  utimesSync(file, atime, mtime);
  return () => {
    writeFileSync(file, original);
    utimesSync(file, atime, mtime);
  };
}

function content(index: CardIndex): CardIndex {
  return { ...index, built: '' };
}

describe('per-pack index refresh', () => {
  it('re-reads only the changed pack and equals a full build', async () => {
    const root = library();
    await loadIndex(root);
    expect(existsSync(join(root, ID_INDEX_PATH))).toBe(true);

    const restore = damageUnnoticed(root, TILE_FILE);
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    const refreshed = await loadIndex(root);
    restore();

    const full = await buildIndex(root);
    expect(refreshed.cards.find((card) => card.id === ORC)?.title).toBe('Orc Chief');
    expect(content(refreshed)).toEqual(content(full));
    // The persisted index is the refreshed one, and its sidecar serves the new card by offset.
    expect(content(JSON.parse(readFileSync(join(root, INDEX_PATH), 'utf8')) as CardIndex)).toEqual(content(full));
    expect((await loadIdIndex(root, [ORC])).cards).toEqual([full.cards.find((card) => card.id === ORC)]);
  });

  it('re-resolves other packs whose cards use a changed collection', async () => {
    const root = library();
    // A second pack whose asset belongs to the mini-dungeon collection.
    const borrowed = join(root, 'packs/aaa-borrowed/cards');
    mkdirSync(borrowed, { recursive: true });
    const orc = JSON.parse(readFileSync(join(root, ORC_FILE), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(borrowed, 'orc.card.json'), JSON.stringify({ ...orc, id: 't1:aaa-borrowed/orc@1.0' }));
    await loadIndex(root);

    await edit(root, COLLECTION_FILE, (card) => {
      const rights = card.rights as { basis: Array<{ uses: string[] }> };
      rights.basis[0]!.uses = ['vision-input'];
    });
    const refreshed = await loadIndex(root);
    const full = await buildIndex(root);
    expect(refreshed.cards.find((card) => card.id === 't1:aaa-borrowed/orc@1.0')?.resolved.rights.uses).toEqual([
      'vision-input',
    ]);
    expect(content(refreshed)).toEqual(content(full));
  });

  it('checks a reused pack against its original samples when locking', async () => {
    const root = library();
    await loadIndex(root);
    const restore = damageUnnoticed(root, TILE_FILE);
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    await loadIndex(root);

    const tile = { ids: [TILE], requireCurrentSources: true };
    try {
      expect(await readPublishedCards(root, tile)).toBeUndefined();
      const orc = await readPublishedCards(root, { ids: [ORC], requireCurrentSources: true });
      expect(orc?.cards[0]?.title).toBe('Orc Chief');
    } finally {
      restore();
    }
    expect((await readPublishedCards(root, tile))?.cards[0]?.id).toBe(TILE);
  });

  it('drops a removed pack and adds a new one in library order', async () => {
    const root = library();
    await loadIndex(root);
    rmSync(join(root, 'packs/kenney-particle-pack'), { recursive: true });
    cpSync(join(root, 'packs/kenney-mini-dungeon'), join(root, 'packs/kenney-mini-dungeon-copy'), { recursive: true });
    const restore = damageUnnoticed(root, TILE_FILE);
    const refreshed = await loadIndex(root);
    restore();
    expect(content(refreshed)).toEqual(content(await buildIndex(root)));
  });

  it('rebuilds in full when the sidecar does not belong to the index', async () => {
    const root = library();
    await loadIndex(root);
    rmSync(join(root, ID_INDEX_PATH));
    const restore = damageUnnoticed(root, TILE_FILE);
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    // Without attribution the refresh cannot split the old index, so every file is read, damage included.
    const rebuilt = await loadIndex(root);
    restore();
    expect(rebuilt.errors.map((error) => error.path)).toContain(TILE_FILE);
  });
});

describe('imported thumbnails', () => {
  const MINI = 't1:kenney-mini-dungeon@2.0';
  const thumb = `sha256:${'a'.repeat(64)}`;
  type Imported = { previews?: { blob?: Record<string, string> }; visibility?: string };

  /** An index as `gm packs index --import-previews` writes it: the mapping lives here, in no card file. */
  async function imported(): Promise<string> {
    const root = library();
    const index = await buildIndex(root);
    const card = index.collections[MINI] as unknown as Imported;
    card.previews!.blob = { thumb };
    card.visibility = 'library';
    await writeIndex(root, index);
    return root;
  }

  /** The mapping must reach the caller, the saved index and the published rows the catalogue reads. */
  async function expectKept(root: string): Promise<void> {
    const kept = { previews: { blob: { thumb } }, visibility: 'library' };
    expect((await loadIndex(root)).collections[MINI]).toMatchObject(kept);
    const saved = JSON.parse(readFileSync(join(root, INDEX_PATH), 'utf8')) as CardIndex;
    expect(saved.collections[MINI]).toMatchObject(kept);
    expect((await loadIdIndex(root, [MINI])).collections[MINI]).toMatchObject(kept);
  }

  it('survive an edit to a card in the same pack', async () => {
    const root = await imported();
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    await expectKept(root);
  });

  it('survive a full rebuild when the sidecar does not belong to the index', async () => {
    const root = await imported();
    rmSync(join(root, ID_INDEX_PATH));
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    await expectKept(root);
  });

  it('survive a full rebuild when the saved index has an older format', async () => {
    const root = await imported();
    const saved = JSON.parse(readFileSync(join(root, INDEX_PATH), 'utf8')) as CardIndex;
    writeFileSync(join(root, INDEX_PATH), JSON.stringify({ ...saved, version: 'older' }));
    await expectKept(root);
  });
});

describe('fast ID lookups', () => {
  it('serve a card by offset while only an unrelated card was edited in place', async () => {
    const root = library();
    await loadIndex(root);
    await edit(root, TILE_FILE, (card) => (card.title = 'Edited elsewhere'));
    // Stamps cannot see an in-place edit; the ORC lookup checks only its own and its collection's files.
    expect((await loadIdIndex(root, [ORC])).cards.map((card) => card.id)).toEqual([ORC]);
  });

  it('fall back to the full index when the requested card was edited in place', async () => {
    const root = library();
    await loadIndex(root);
    await edit(root, ORC_FILE, (card) => (card.title = 'Orc Chief'));
    const index = await loadIdIndex(root, [ORC]);
    expect(index.cards.length).toBeGreaterThan(1);
    expect(index.cards.find((card) => card.id === ORC)?.title).toBe('Orc Chief');
  });

  it('fall back when the collection card behind a requested card changed', async () => {
    const root = library();
    await loadIndex(root);
    await edit(root, COLLECTION_FILE, (card) => (card.title = 'Renamed'));
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
  });

  it('become fast again after a full check finds a touched directory unchanged', async () => {
    const root = library();
    await loadIndex(root);
    // A temporary file that came and went changes the directory but no card.
    const scratch = join(root, 'packs/kenney-mini-dungeon/cards/.scratch');
    writeFileSync(scratch, '');
    rmSync(scratch);
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
    expect((await loadIdIndex(root, [ORC])).cards.map((card) => card.id)).toEqual([ORC]);
  });
});
