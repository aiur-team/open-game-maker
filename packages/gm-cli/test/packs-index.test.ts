import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { StyleFamily } from '@ogm/asset-cards';

import { gm, tempDir } from './helpers.js';
import { MANIFEST_LINES, SOURCE_CARD, mapsLibrary, put, rightsLibrary } from './library-rights.js';

const familyState = vi.hoisted(() => ({ enabled: false, written: [] as StyleFamily[] }));

vi.mock('@ogm/asset-cards', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ogm/asset-cards')>();
  return {
    ...actual,
    loadFamilies: () =>
      familyState.enabled
        ? actual.loadFamilies().map((family) => ({
            ...family,
            coverage: { characters: false, environment: false, props: false, ui: false, sfx: false, music: false },
            creation_choice: false,
          }))
        : actual.loadFamilies(),
    writeFamilies: (families: StyleFamily[]) => {
      if (!familyState.enabled) throw new Error('unexpected style-family write');
      familyState.written = structuredClone(families);
    },
  };
});

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

function sha(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/** Every `*.card.json` under the library, path → bytes. */
function cardBytes(root: string): Map<string, string> {
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.card.json'));
  return new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]));
}

type Entry = { id: string; previews?: { blob?: Record<string, string> }; visibility?: string };

function entry(root: string, id: string): Entry {
  const index = JSON.parse(readFileSync(join(root, 'index', 'cards.index.json'), 'utf8')) as { cards: Entry[] };
  return index.cards.find((card) => card.id === id)!;
}

function blobs(blobRoot: string): string[] {
  try {
    return readdirSync(join(blobRoot, 'blobs', 'sha256')).filter((name) => !name.endsWith('.json'));
  } catch {
    return [];
  }
}

describe('gm packs index', () => {
  it('reports an invalid layout when rebuilding the map index', async () => {
    const root = mapsLibrary();
    const relative = 'inspiration/cc0-dungeon-maps/layouts/small-crypt.layout.json';
    const path = join(root, relative);
    const layout = JSON.parse(readFileSync(path, 'utf8'));
    layout.source.content_hash = `sha256:${'f'.repeat(64)}`;
    writeFileSync(path, JSON.stringify(layout));

    const result = await gm(['packs', 'index', '--json'], { env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(0);
    expect(result.err).toContainEqual(expect.stringContaining(`invalid: ${relative}: source content hash`));
  });

  it('rebuilds the index and prints counts and errors', async () => {
    const root = rightsLibrary();
    const result = await gm(['packs', 'index', '--json'], { env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(0);
    const summary = JSON.parse(result.out[0]!);
    expect(summary.cards).toBeGreaterThan(0);
    expect(summary.errors).toBe(2);
    expect(summary.error_paths).toEqual(
      expect.arrayContaining(['packs/kenney-mini-dungeon/cards/broken-status.card.json']),
    );
    expect(summary.put).toBeUndefined();
  });

  it('imports previews and private manifests as blobs, maps them on index entries only, and re-runs put nothing', async () => {
    const root = rightsLibrary();
    const blobRoot = tempDir('gm-blobs-');
    const cardsBefore = cardBytes(root);
    const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobRoot };

    const first = await gm(['packs', 'index', '--import-previews', '--json'], { env });
    expect(first.code).toBe(0);
    // Two previews (one public, one private) and one private hash manifest.
    expect(JSON.parse(first.out[0]!)).toMatchObject({ put: 3, skipped: 0 });
    const stored = ['cc0 orc thumb bytes', 'private thumb bytes', `${MANIFEST_LINES.join('\n')}\n`];
    expect(blobs(blobRoot).sort()).toEqual(stored.map((text) => sha(text).slice('sha256:'.length)).sort());

    expect(entry(root, SOURCE_CARD)).toMatchObject({
      previews: { blob: { thumb: sha('private thumb bytes') } },
      visibility: 'private',
    });
    expect(entry(root, ORC)).toMatchObject({
      previews: { blob: { thumb: sha('cc0 orc thumb bytes') } },
      visibility: 'library',
    });
    expect(cardBytes(root)).toEqual(cardsBefore);

    const second = await gm(['packs', 'index', '--import-previews', '--json'], { env });
    expect(JSON.parse(second.out[0]!)).toMatchObject({ put: 0, skipped: 3 });
    expect(blobs(blobRoot)).toHaveLength(3);
  });

  it('keeps the imported mapping when a later rebuild imports nothing', async () => {
    const root = rightsLibrary();
    const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') };
    expect((await gm(['packs', 'index', '--import-previews'], { env })).code).toBe(0);
    const imported = entry(root, ORC);

    expect((await gm(['packs', 'index'], { env })).code).toBe(0);
    expect(imported.previews?.blob).toEqual({ thumb: sha('cc0 orc thumb bytes') });
    expect(entry(root, ORC)).toEqual(imported);
    expect(entry(root, SOURCE_CARD)).toMatchObject({
      previews: { blob: { thumb: sha('private thumb bytes') } },
      visibility: 'private',
    });
  });

  it("imports a public collection's own pack-folder thumb, never a private pack's", async () => {
    // Live collection thumbs sit at packs/<id>/icon.png, outside previews/; without them every New Game World tile
    // falls back to its icon (#1867). A paid/private pack's thumb must never enter the store.
    const root = rightsLibrary();
    put(root, 'packs/kenney-mini-dungeon/icon.png', 'kenney icon bytes');
    const synty = join(root, 'packs/synty-polygon-goblin-war-camp/collection.card.json');
    const card = JSON.parse(readFileSync(synty, 'utf8'));
    card.previews = { thumb: 'packs/synty-polygon-goblin-war-camp/icon.png' };
    writeFileSync(synty, JSON.stringify(card));
    put(root, 'packs/synty-polygon-goblin-war-camp/icon.png', 'synty icon bytes');
    const blobRoot = tempDir('gm-blobs-');
    const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobRoot };

    const first = await gm(['packs', 'index', '--import-previews', '--json'], { env });
    expect(first.code, first.err.join('\n')).toBe(0);
    expect(JSON.parse(first.out[0]!)).toMatchObject({ put: 4, skipped: 0 });
    expect(entry(root, 't1:kenney-mini-dungeon@2.0')).toMatchObject({
      previews: { blob: { thumb: sha('kenney icon bytes') } },
      visibility: 'library',
    });
    expect(entry(root, 't1:synty-polygon-goblin-war-camp@v3').previews?.blob).toBeUndefined();
    expect(blobs(blobRoot)).not.toContain(sha('synty icon bytes').slice('sha256:'.length));

    const second = await gm(['packs', 'index', '--import-previews', '--json'], { env });
    expect(JSON.parse(second.out[0]!)).toMatchObject({ put: 0, skipped: 4 });
  });

  it('exits 2 naming OGM_BLOB_ROOT when --import-previews has no blob root', async () => {
    const root = rightsLibrary();
    const result = await gm(['packs', 'index', '--import-previews'], { env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(2);
    expect(result.err[0]).toContain('OGM_BLOB_ROOT');
  });

  it('recomputes and writes style-family coverage with --families', async () => {
    familyState.enabled = true;
    familyState.written = [];
    try {
      const root = rightsLibrary();
      const result = await gm(['packs', 'index', '--families'], { env: { OGM_ASSETS_ROOT: root } });

      expect(result.code).toBe(0);
      expect(result.out).toContain('family  characters  environment  props  ui  sfx  music  creation_choice');
      expect(familyState.written).toHaveLength(8);
      expect(familyState.written.find((family) => family.id === 'chunky-low-poly')?.coverage).toMatchObject({
        characters: true,
        environment: true,
        props: true,
      });
    } finally {
      familyState.enabled = false;
    }
  });
});
