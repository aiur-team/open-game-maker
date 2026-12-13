import { join } from 'node:path';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildIndex, INDEX_PATH, loadIdIndex, writeIndex } from '../src/index.js';
import {
  buildInfo,
  identityOf,
  PUBLISHED_CARD_FORMAT,
  publishedCardStamp,
  readPublishedCards,
  writeIdIndex,
} from '../src/id-index.js';
import { writeIndexJson } from '../src/index-json.js';
import { libraryCopy } from './helpers.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

describe('ID index', () => {
  it('keeps serving the prior card generation independently of the replacement JSON and its sources', async () => {
    const root = libraryCopy();
    try {
      const full = await buildIndex(root);
      await writeIndex(root, full);
      const selection = { ids: [ORC, 'unknown'], collectionPacks: ['kenney-mini-dungeon'] };
      const original = await readPublishedCards(root, selection);
      expect(original?.cards).toEqual(full.cards.filter((card) => card.id === ORC));
      expect(Object.keys(original?.collections ?? {})).toEqual(['t1:kenney-mini-dungeon@2.0']);
      const stamp = await publishedCardStamp(root);
      writeFileSync(join(root, 'index/cards.index.json'), 'the next generation has yet to publish its sidecar');
      rmSync(join(root, 'packs'), { recursive: true });
      expect(await publishedCardStamp(root)).toBe(stamp);
      expect(await readPublishedCards(root, selection)).toEqual(original);
      const legacy = join(root, 'index/legacy.sqlite');
      const db = new DatabaseSync(legacy);
      db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('format', '2')");
      db.close();
      renameSync(legacy, join(root, 'index/cards.ids.sqlite'));
      expect(await publishedCardStamp(root)).toBe(stamp);
      expect(await readPublishedCards(root, selection)).toEqual(original);
      expect(await readPublishedCards(root, { ...selection, requireCurrentSources: true })).toBeUndefined();

      const incomplete = join(root, 'index/incomplete.sqlite');
      const partial = new DatabaseSync(incomplete);
      partial.exec(
        `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('publishedFormat', '${PUBLISHED_CARD_FORMAT}')`,
      );
      partial.close();
      renameSync(incomplete, join(root, 'index/cards.ids.sqlite'));
      expect(await readPublishedCards(root, selection)).toEqual(original);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails a sidecar write when its JSON was replaced before the worker opened it', async () => {
    const root = libraryCopy();
    try {
      const index = await buildIndex(root);
      mkdirSync(join(root, 'index'));
      const path = join(root, INDEX_PATH);
      const offsets = await writeIndexJson(path, index);
      const identity = identityOf(statSync(path));
      const replacement = join(root, 'index/replacement.json');
      copyFileSync(path, replacement);
      renameSync(replacement, path);

      await expect(writeIdIndex(root, index, buildInfo.get(index)!, offsets, identity, Date.now())).rejects.toThrow(
        'changed while the card sidecar was being built',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('waits for changed pack membership on a current-source read', async () => {
    const root = libraryCopy();
    try {
      const selection = { ids: [ORC], requireCurrentSources: true };
      await writeIndex(root, await buildIndex(root));
      expect((await readPublishedCards(root, selection))?.cards.map((card) => card.id)).toEqual([ORC]);

      writeFileSync(join(root, 'packs/kenney-mini-dungeon/cards/.indexignore'), '');
      expect(await readPublishedCards(root, selection)).toBeUndefined();
      await writeIndex(root, await buildIndex(root));
      expect((await readPublishedCards(root, selection))?.cards).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps both indexes of the newest build when an older writer finishes late', async () => {
    const root = libraryCopy();
    try {
      const older = await buildIndex(root);
      const newer = await buildIndex(root);
      const card = newer.cards.find(({ id }) => id === ORC)!;
      card.title = 'Newer orc';
      const started = Date.now();
      await writeIndex(root, newer, started);
      await expect(writeIndex(root, older, started - 1)).rejects.toThrow('a newer card index build');
      expect((await readPublishedCards(root, { ids: [ORC] }))?.cards[0]?.title).toBe('Newer orc');
      expect((await loadIdIndex(root, [ORC])).cards[0]?.title).toBe('Newer orc');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reads only requested cards while preserving collection metadata', async () => {
    const root = libraryCopy();
    const full = await buildIndex(root);
    await writeIndex(root, full);
    const result = await loadIdIndex(root, [ORC, 'unknown']);
    expect(result.cards).toEqual(full.cards.filter((card) => card.id === ORC));
    expect(result.collections).toEqual(full.collections);
  });

  it('falls back when a card changes or the sidecar is absent', async () => {
    const root = libraryCopy();
    await writeIndex(root, await buildIndex(root));
    const path = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
    const future = new Date(Date.now() + 5000);
    utimesSync(path, future, future);
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
    unlinkSync(join(root, 'index/cards.ids.sqlite'));
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
  });

  it('invalidates on a newly added card', async () => {
    const root = libraryCopy();
    const source = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
    const empty = join(root, 'packs/kenney-mini-dungeon/cards/empty');
    const nested = join(empty, 'nested');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(empty, '.indexignore'), '');
    await writeIndex(root, await buildIndex(root));
    copyFileSync(source, join(nested, 'new-card.card.json'));
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
  });

  it('keeps the last indexed card when an id occurs twice, matching CLI lookup', async () => {
    const root = libraryCopy();
    const cards = join(root, 'packs/kenney-mini-dungeon/cards');
    const duplicate = JSON.parse(readFileSync(join(cards, 'character-orc.card.json'), 'utf8')) as { title: string };
    duplicate.title = 'Duplicate orc';
    writeFileSync(join(cards, 'zz-duplicate.card.json'), JSON.stringify(duplicate));
    const index = await buildIndex(root);
    await writeIndex(root, index);
    expect((await loadIdIndex(root, [ORC])).cards[0]).toEqual(index.cards.filter((card) => card.id === ORC).at(-1));
  });

  it('falls back when the sidecar belongs to an index on another device', async () => {
    const root = libraryCopy();
    await writeIndex(root, await buildIndex(root));
    const db = new DatabaseSync(join(root, 'index/cards.ids.sqlite'));
    const row = db.prepare("SELECT value FROM meta WHERE key = 'identity'").get() as { value: string };
    const identity = JSON.parse(row.value) as { dev: number };
    identity.dev += 1;
    db.prepare("UPDATE meta SET value = ? WHERE key = 'identity'").run(JSON.stringify(identity));
    db.close();
    expect((await loadIdIndex(root, [ORC])).cards.length).toBeGreaterThan(1);
  });

  it('writes no sidecar for an index without build facts, so a stale one cannot vouch for it', async () => {
    const root = libraryCopy();
    const index = await buildIndex(root);
    await writeIndex(root, index);
    await writeIndex(root, { ...index, vocab: 'edited copy' });
    // The old sidecar names the replaced file, so the lookup falls back to reading the edited copy in full.
    const found = await loadIdIndex(root, [ORC]);
    expect(found.vocab).toBe('edited copy');
    expect(found.cards.length).toBeGreaterThan(1);
  });
});
