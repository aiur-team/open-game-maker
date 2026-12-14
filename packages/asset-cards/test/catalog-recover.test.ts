import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it, vi } from 'vitest';

import {
  CATALOG_SNAPSHOT_PATH,
  catalogTaxonomy,
  loadCatalog,
  loadIndex,
  searchCatalog,
  searchCatalogPage,
  searchCatalogue,
  writeCatalogSnapshot,
} from '../src/index.js';
import { formatCatalogRow } from '../src/search.js';
import { taxonomyThumbnailCandidates } from '../src/taxonomy-thumbnail-selection.js';
import { taxonomyThumbnailNodeKey } from '../src/taxonomy-thumbnail-store.js';
import { libraryCopy } from './helpers.js';

it('recovers compatible fields from an older card only after validating its parent rights', async () => {
  const root = libraryCopy();
  try {
    const pack = join(root, 'packs', 'kenney-mini-dungeon');
    const collectionPath = join(pack, 'collection.card.json');
    const cardPath = join(pack, 'cards', 'character-orc.card.json');
    const parent = JSON.parse(readFileSync(collectionPath, 'utf8'));
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    parent.legacy_metadata = true;
    card.legacy_metadata = true;
    parent.describe.style_family = 'pixel-art';
    card.describe.style_family = 'flat-cartoon';
    card.kind = 'sprite';
    card.image = { pixel_art: true };
    card.anim = { rig: { skin_mesh: 'Mannequin' }, clips: [{ name: 'Walk', duration_s: 1, thumb: '../unsafe.png' }] };
    card.sprite = {
      drawn_view: 'iso',
      sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 6, files: ['private.png'] }],
    };
    writeFileSync(collectionPath, JSON.stringify(parent));
    writeFileSync(cardPath, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const recovered = index.assets.find((asset) => asset.id === card.id);
    expect(recovered?.rights.uses).toContain('in-game');
    expect(recovered).toMatchObject({ unindexed: true });
    expect(recovered?.style).toBe('flat-cartoon');
    expect(recovered?.previews.source).toContain('/media/source');
    expect(recovered?.mannequin).toBe(true);
    expect(recovered?.sprite).toEqual({
      sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 6 }],
    });
    expect(index.recovered.has(card.id)).toBe(true);
    expect(catalogTaxonomy(recovered!)).toMatchObject({ look: 'pixel-art', content: 'monsters', views: ['iso'] });
    const thumbnails = await taxonomyThumbnailCandidates(index);
    const candidate = thumbnails.get(taxonomyThumbnailNodeKey(['visual']))?.candidates.find(({ id }) => id === card.id);
    expect(candidate?.tags).toEqual(expect.arrayContaining(['orc', 'character', 'playful']));

    parent.rights.basis = [];
    writeFileSync(collectionPath, JSON.stringify(parent));
    rmSync(join(root, 'index', 'cards.index.json'));
    const unsafe = await loadCatalog(root);
    expect(unsafe.assets.some((asset) => asset.id === card.id)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('preserves an ambience subtype when recovering an older audio card', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'audio';
    card.subkind = 'ambience/rain';
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const recovered = index.assets.find((asset) => asset.id === card.id)!;
    expect(catalogTaxonomy(recovered).audioKind).toBe('ambience');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('does not expose draft audio recovered from an older card in ordinary search', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'audio';
    card.subkind = 'sfx';
    card.status = 'draft';
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    expect(index.assets.some((asset) => asset.id === card.id)).toBe(true);
    expect(searchCatalog(index, { words: 'orc' }).some((asset) => asset.id === card.id)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('preserves a human-locked view on a recovered top-down pack card', async () => {
  const root = libraryCopy();
  try {
    const id = 'smallscaleint-2d-zombie-pack-2-top-down';
    const pack = join(root, 'packs', id);
    renameSync(join(root, 'packs', 'kenney-mini-dungeon'), pack);
    const collectionPath = join(pack, 'collection.card.json');
    const cardPath = join(pack, 'cards', 'character-orc.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
    collection.id = `t1:${id}@2.0`;
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    card.id = `t1:${id}/orc@2.0`;
    card.collection = collection.id;
    card.kind = 'sprite';
    card.sprite = { drawn_view: 'iso' };
    card.legacy_metadata = true;
    card.provenance = {
      '*': { by: 'code', tool: 'smallscaleint-layout@0.1', at: '2026-12-01T00:00:00Z' },
      'sprite.drawn_view': { by: 'human', locked: true, at: '2026-12-01T00:00:00Z' },
    };
    writeFileSync(collectionPath, JSON.stringify(collection));
    writeFileSync(cardPath, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id }] }));
    const index = await loadCatalog(root);
    const asset = index.assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).views).toEqual(['iso']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('retains measured font metadata when a compatible older card is recovered', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'ui';
    card.subkind = 'font';
    card.font = { family: 'Example Font', style: 'Regular', glyph_ranges: [], formats: ['ttf'] };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const font = searchCatalog(index, { kind: 'font', words: 'Example Font' }).find((item) => item.id === card.id);
    expect(font?.font).toEqual(card.font);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('recovers tool fields independently when other tool metadata is malformed', async () => {
  const root = libraryCopy();
  try {
    const pack = 'kenney-mini-dungeon';
    const path = join(root, 'packs', pack, 'cards', 'character-orc.card.json');
    const source = JSON.parse(readFileSync(path, 'utf8'));
    const card = {
      ...source,
      legacy_metadata: true,
      kind: 'tool',
      subkind: 'library',
      describe: { ...source.describe, style_family: 'any' },
    };
    const unknownStyle = {
      ...card,
      tool: { capabilities: ['weather.snow'], styles: ['legacy-pixel'] },
    };
    const badIntegration = {
      ...card,
      id: `t1:${pack}/legacy-tool@2.0`,
      tool: { capabilities: ['weather.snow'], styles: ['pixel-art'], integration: 'legacy entry point' },
      previews: { sheet: '../invalid.png', thumb: 'tools/legacy/preview.png' },
    };
    const badPreviews = {
      ...card,
      id: `t1:${pack}/invalid-previews-tool@2.0`,
      tool: { capabilities: ['weather.snow'], styles: ['flat-cartoon'] },
      previews: null,
    };
    writeFileSync(path, JSON.stringify(unknownStyle));
    writeFileSync(join(root, 'packs', pack, 'cards', 'legacy-tool.card.json'), JSON.stringify(badIntegration));
    writeFileSync(join(root, 'packs', pack, 'cards', 'invalid-previews-tool.card.json'), JSON.stringify(badPreviews));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack }] }));

    const index = await loadCatalog(root);
    const query = { words: 'snow', kind: 'tool' } as const;
    expect(searchCatalog(index, query).map(({ id }) => id)).toEqual(
      expect.arrayContaining([unknownStyle.id, badIntegration.id]),
    );
    expect(searchCatalog(index, { ...query, gameFamily: 'pixel-art' })).toEqual([
      expect.objectContaining({
        id: badIntegration.id,
        toolStyles: ['pixel-art'],
        previews: expect.objectContaining({ thumb: expect.stringContaining('/media/thumb') }),
      }),
    ]);
    expect(searchCatalog(index, { ...query, style: 'any' }).map(({ id }) => id)).toContain(unknownStyle.id);
    expect(searchCatalog(index, { ...query, gameFamily: 'flat-cartoon' }).map(({ id }) => id)).toContain(
      badPreviews.id,
    );
    expect(searchCatalogPage(index, query, 10).facets.style?.any).toBe(3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps recovered tool capabilities and style restrictions in memory and snapshots', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'tool/library';
    delete card.subkind;
    card.describe.style_family = 'pixel-art';
    card.tool = { capabilities: ['weather.snow'], styles: ['pixel-art', 'flat-cartoon'], runtime: ['browser'] };
    card.previews = {
      sheet: 'https://example.test/preview.png',
      thumb: 'tools/legacy/preview.png',
      loop: '../invalid.mp4',
    };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));

    const cards = await loadIndex(root);
    const started = Date.now();
    const index = await loadCatalog(root, cards);
    const matching = { words: 'snow', gameFamily: 'pixel-art' };
    const secondStyle = { words: 'snow', gameFamily: 'flat-cartoon' };
    const other = { words: 'snow', gameFamily: 'chunky-low-poly' };
    expect(searchCatalog(index, matching).map((asset) => asset.id)).toContain(card.id);
    expect(searchCatalog(index, secondStyle).map((asset) => asset.id)).toContain(card.id);
    expect(searchCatalog(index, other).map((asset) => asset.id)).not.toContain(card.id);
    const facets = searchCatalogPage(index, { words: 'snow' }, 10).facets.style!;
    expect(facets['pixel-art']).toBe(1);
    expect(facets['flat-cartoon']).toBe(1);
    expect(facets.any).toBeUndefined();
    expect(searchCatalog(index, { words: 'snow', style: 'any' }).map((asset) => asset.id)).not.toContain(card.id);
    await writeCatalogSnapshot(root, index, cards, started);
    const hit = (await searchCatalogue(root, matching, 10)).find(({ asset }) => asset.id === card.id);
    expect(hit).toMatchObject({
      recoveredToolPreview: card.previews.thumb,
    });
    expect(hit?.asset.previews.sheet).toBeUndefined();
    expect(hit?.asset.previews.loop).toBeUndefined();
    expect(formatCatalogRow(hit!)).toContain(`preview=${card.previews.thumb}`);
    // Older snapshots can expose the API media URL without storing the library-relative key.
    expect(formatCatalogRow({ asset: hit!.asset })).not.toContain('preview=');
    expect((await searchCatalogue(root, secondStyle, 10)).map(({ asset }) => asset.id)).toContain(card.id);
    expect(
      (await searchCatalogue(root, matching, 10)).find(({ asset }) => asset.id === card.id)?.asset.toolStyles,
    ).toEqual(['pixel-art', 'flat-cartoon']);
    expect((await searchCatalogue(root, other, 10)).map(({ asset }) => asset.id)).not.toContain(card.id);
    expect(
      (await searchCatalogue(root, { words: 'snow', style: 'flat-cartoon' }, 10)).map(({ asset }) => asset.id),
    ).toContain(card.id);

    // Simulate a snapshot made before recovered styles were stored: unknown compatibility must fail closed.
    const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
    try {
      const row = db.prepare('SELECT position, lean FROM rows WHERE kind = ?').get('tool') as {
        position: number;
        lean: string;
      };
      const lean = JSON.parse(row.lean);
      delete lean.state.toolStyles;
      db.prepare('UPDATE rows SET lean = ? WHERE position = ?').run(JSON.stringify(lean), row.position);
      db.prepare('DELETE FROM meta WHERE key = ?').run('toolProjection');
    } finally {
      db.close();
    }
    expect((await searchCatalogue(root, matching, 10)).map(({ asset }) => asset.id)).not.toContain(card.id);
    await vi.waitFor(
      async () => expect((await searchCatalogue(root, matching, 10)).map(({ asset }) => asset.id)).toContain(card.id),
      { timeout: 30_000, interval: 100 },
    );

    // A recovered tool with no metadata has unknown compatibility in memory and in a new snapshot.
    delete card.tool;
    card.title = 'Snow unknown';
    writeFileSync(path, JSON.stringify(card));
    rmSync(join(root, 'index', 'cards.index.json'));
    const unknownCards = await loadIndex(root);
    const unknownStarted = Date.now();
    const unknown = await loadCatalog(root, unknownCards);
    expect(searchCatalog(unknown, { words: 'snow' }).map((asset) => asset.id)).toContain(card.id);
    expect(searchCatalog(unknown, matching).map((asset) => asset.id)).not.toContain(card.id);
    await writeCatalogSnapshot(root, unknown, unknownCards, unknownStarted);
    expect((await searchCatalogue(root, matching, 10)).map(({ asset }) => asset.id)).not.toContain(card.id);
    const scalarStyle = await searchCatalogue(root, { words: 'snow', style: 'pixel-art' }, 10);
    expect(scalarStyle.map(({ asset }) => asset.id)).toContain(card.id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('refreshes an older snapshot that omitted every recoverable tool', async () => {
  const root = libraryCopy();
  const warning = vi.spyOn(process, 'emitWarning');
  try {
    const pack = 'kenney-mini-dungeon';
    const path = join(root, 'packs', pack, 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'tool';
    card.subkind = 'library';
    card.tool = { capabilities: ['weather.snow'], styles: ['pixel-art'] };
    card.previews = { sheet: '../invalid.png', thumb: 'tools/legacy/preview.png' };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack }] }));

    const cards = await loadIndex(root);
    const started = Date.now();
    const index = await loadCatalog(root, cards);
    const withoutTools = { ...index, assets: index.assets.filter(({ kind }) => kind !== 'tool') };
    await writeCatalogSnapshot(root, withoutTools, cards, started);
    const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
    try {
      db.prepare('DELETE FROM meta WHERE key = ?').run('toolProjection');
    } finally {
      db.close();
    }

    const query = { words: 'snow', kind: 'tool', gameFamily: 'pixel-art' } as const;
    expect((await searchCatalogue(root, query, 10)).map(({ asset }) => asset.id)).not.toContain(card.id);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('is stale'), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });
    await vi.waitFor(
      async () => expect((await searchCatalogue(root, query, 10)).map(({ asset }) => asset.id)).toContain(card.id),
      { timeout: 30_000, interval: 100 },
    );
  } finally {
    warning.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('refreshes scoped search after in-place edits quarantine and restore a recovered tool', async () => {
  const root = libraryCopy();
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  try {
    const pack = 'kenney-mini-dungeon';
    const path = join(root, 'packs', pack, 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'tool';
    card.subkind = 'library';
    card.tool = { capabilities: ['weather.snow'], styles: ['pixel-art'] };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack }] }));

    const cards = await loadIndex(root);
    const started = Date.now();
    const index = await loadCatalog(root, cards);
    await writeCatalogSnapshot(root, index, cards, started);

    const query = { words: 'snow', kind: 'tool', gameFamily: 'pixel-art', use: 'in-game' } as const;
    expect(await searchCatalogue(root, query, 10)).toMatchObject([{ asset: { id: card.id } }]);
    expect(warning).not.toHaveBeenCalledWith(expect.anything(), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });

    card.status = 'quarantined';
    writeFileSync(path, JSON.stringify(card));
    await searchCatalogue(root, query, 10);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('is stale'), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });
    await vi.waitFor(async () => expect(await searchCatalogue(root, query, 10)).toEqual([]), {
      timeout: 30_000,
      interval: 100,
    });

    warning.mockClear();
    card.status = 'reviewed';
    writeFileSync(path, JSON.stringify(card));
    await searchCatalogue(root, query, 10);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('is stale'), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });
    await vi.waitFor(
      async () => expect(await searchCatalogue(root, query, 10)).toMatchObject([{ asset: { id: card.id } }]),
      { timeout: 30_000, interval: 100 },
    );
  } finally {
    warning.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('refreshes scoped search when an in-place edit makes a validated tool compatible', async () => {
  const root = libraryCopy();
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  try {
    const pack = 'kenney-mini-dungeon';
    const path = join(root, 'packs', pack, 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.kind = 'tool';
    card.subkind = 'library';
    card.tool = {
      url: 'https://example.test/snow',
      capabilities: ['weather.snow'],
      runtime: ['browser'],
      styles: ['flat-cartoon'],
    };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack }] }));

    const cards = await loadIndex(root);
    expect(cards.cards.find(({ id }) => id === card.id)?.tool?.styles).toEqual(['flat-cartoon']);
    const started = Date.now();
    const index = await loadCatalog(root, cards);
    await writeCatalogSnapshot(root, index, cards, started);

    const query = { words: 'snow', kind: 'tool', gameFamily: 'pixel-art' } as const;
    expect(await searchCatalogue(root, query, 10)).toEqual([]);
    expect(warning).not.toHaveBeenCalledWith(expect.anything(), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });

    card.tool.styles = ['pixel-art'];
    writeFileSync(path, JSON.stringify(card));
    await searchCatalogue(root, query, 10);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('is stale'), { code: 'OGM_CATALOG_SNAPSHOT_STALE' });
    await vi.waitFor(
      async () => expect(await searchCatalogue(root, query, 10)).toMatchObject([{ asset: { id: card.id } }]),
      { timeout: 30_000, interval: 100 },
    );
  } finally {
    warning.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
