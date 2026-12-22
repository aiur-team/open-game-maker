import { describe, expect, it } from 'vitest';

import {
  CATALOG_KINDS,
  buildCatalog,
  buildIndex,
  catalogTaxonomy,
  search,
  searchCatalog,
  searchCatalogPage,
  type CatalogQuery,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';

describe('asset catalogue projection', () => {
  it('sorts numbered audio titles before paging and binds the cursor to the browser sort', async () => {
    const catalogue = buildCatalog(await buildIndex(FIXTURE), [{ id: 'kenney-music-loops' }]);
    const template = catalogue.assets.find((asset) => asset.kind === 'music' && !asset.cardType)!;
    catalogue.assets = [
      { ...template, id: 'a', title: 'Track 10' },
      { ...template, id: 'b', title: 'Track 2' },
      { ...template, id: 'c', title: 'Track 2' },
    ];
    const ascending: CatalogQuery = { browse: { path: ['audio', 'music'], mode: 'results', sort: 'az' } };
    const descending: CatalogQuery = { browse: { path: ['audio', 'music'], mode: 'results', sort: 'za' } };
    const first = searchCatalogPage(catalogue, ascending, 1);
    expect(first.assets.map(({ id }) => id)).toEqual(['b']);
    expect(searchCatalogPage(catalogue, ascending, 2, first.nextCursor!, false).assets.map(({ id }) => id)).toEqual([
      'c',
      'a',
    ]);
    expect(searchCatalogPage(catalogue, descending, 3).assets.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(() => searchCatalogPage(catalogue, descending, 2, first.nextCursor!, false)).toThrow(/another query/);
  });

  it('retains item-level taxonomy facts when projecting a card', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    card.subkind = 'character';
    card.image = { width_px: 16, height_px: 16, has_alpha: true, pixel_art: true };
    card.sprite = { drawn_view: 'side' };
    card.describe = { ...card.describe, objects: ['human'], roles: ['hero'] };
    card.resolved.set = 'smallscaleint';
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset)).toMatchObject({
      look: 'pixel-art',
      family: 'smallscaleint',
      content: 'characters',
      views: ['side'],
    });
  }, 60_000);

  it('does not turn ambiguous or explicitly undrawn legacy views into hard filters', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    card.image = { width_px: 16, height_px: 16, has_alpha: true, pixel_art: true };
    card.resolved.style_family = 'isometric-2d';
    card.resolved.pov_fit = ['iso', 'topdown'];
    const project = () =>
      catalogTaxonomy(
        buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!,
      );
    expect(project().views).toEqual([]);
    card.resolved.pov_fit = ['iso'];
    card.sprite = { drawn_view: 'none' };
    expect(project().views).toEqual([]);
  }, 60_000);

  it('inherits an unambiguous collection view while preserving an item view', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    const collection = cards.collections[card.collection!]!;
    Object.assign(card, { id: card.id.replace('kenney-mini-dungeon', 'example-drawn-pack'), kind: 'sprite' });
    delete card.resolved.style_family;
    delete card.sprite;
    collection.collection_info = { ...collection.collection_info!, drawn_view: 'iso' };
    const project = () =>
      catalogTaxonomy(
        buildCatalog(cards, [{ id: 'example-drawn-pack' }]).assets.find((entry) => entry.id === card.id)!,
      );
    expect(project().views).toEqual(['iso']);
    const catalogue = buildCatalog(cards, [{ id: 'example-drawn-pack' }]);
    expect(searchCatalogPage(catalogue, { gameFamily: 'isometric-2d' }, 100).assets.map((entry) => entry.id)).toContain(
      card.id,
    );
    expect(search(cards, { gameFamily: 'isometric-2d' }).map((entry) => entry.id)).toContain(card.id);
    const at = '2026-11-01T00:00:00.000Z';
    card.provenance['*'] = { by: 'code', tool: 'gm-intake@0.1', at };
    card.sprite = { drawn_view: 'none' };
    expect(project().views).toEqual(['iso']);
    card.provenance['sprite.drawn_view'] = { by: 'human', locked: true, at };
    expect(project().views).toEqual([]);
    card.sprite = { drawn_view: 'side' };
    expect(project().views).toEqual(['side']);
  }, 60_000);

  it('keeps SmallScaleInt game searches working without inventing an isometric view', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    Object.assign(card, { id: card.id.replace('kenney-mini-dungeon', 'example-drawn-pack'), kind: 'sprite' });
    card.resolved.set = 'smallscaleint';
    delete card.resolved.style_family;
    delete card.sprite;
    const catalogue = buildCatalog(cards, [{ id: 'example-drawn-pack' }]);
    const asset = catalogue.assets.find((entry) => entry.id === card.id)!;
    expect(searchCatalogPage(catalogue, { gameFamily: 'isometric-2d' }, 100).assets.map((entry) => entry.id)).toContain(
      card.id,
    );
    expect(catalogTaxonomy(asset)).toMatchObject({ family: 'smallscaleint', views: [] });
  }, 60_000);

  it('retains a curated HD look in the catalogue projection', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    card.image = { width_px: 128, height_px: 256, has_alpha: true, pixel_art: true };
    card.describe = { ...card.describe, keywords: ['hd-rendered'] };
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).look).toBe('hd');
  }, 60_000);

  it('uses the collection import metadata when an item has no style or camera tags', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    const collection = cards.collections[card.collection!]!;
    card.kind = 'model';
    delete card.resolved.style_family;
    delete card.resolved.pov_fit;
    collection.style_family = 'detailed-low-poly';
    collection.cameras = ['first-person'];
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset)).toMatchObject({ look: 'low-poly', cameras: ['fps'] });
  }, 60_000);

  it('keeps an asset card’s explicit monster subject in the catalogue projection', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).content).toBe('monsters');
  }, 60_000);

  it('does not treat a keyword as the subject of a projected character', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    card.subkind = 'character';
    card.describe = { ...card.describe, objects: ['knight'], keywords: ['dragon'] };
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).content).toBe('characters');
  }, 60_000);

  it('retains a hero role when projecting a card without a character subtype', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    delete card.subkind;
    card.describe = { ...card.describe, objects: [], roles: ['hero'] };
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).content).toBe('characters');
  }, 60_000);

  it('recovers a source from its inspiration collection instead of the packs directory', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.library_root = 'inspiration/kenney-mini-dungeon';
    const catalog = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(catalog.recovered.get(card.id)?.sourcePath).toMatch(/^inspiration\/kenney-mini-dungeon\/2\.0\/extracted\//);
  }, 60_000);

  it('filters editor candidates before pagination and scopes their cursors', async () => {
    const catalogue = buildCatalog(await buildIndex(FIXTURE), [{ id: 'kenney-mini-dungeon' }]);
    const template = catalogue.assets.find((asset) => asset.cardType !== 'collection')!;
    const base = {
      ...template,
      kind: 'animation' as const,
      targetRigId: 'rig:hero',
      previews: { source: '/api/catalog/media/clip' },
      clips: [{ name: 'swing', duration_s: 1 }],
    };
    catalogue.assets = [
      { ...base, id: 'a-unindexed', unindexed: true },
      { ...base, id: 'b-other', targetRigId: 'rig:other' },
      { ...base, id: 'c-noclip', clips: [] },
      { ...base, id: 'd-no-source', previews: {} },
      { ...base, id: 'e-match' },
      { ...base, id: 'f-model', kind: 'model', rigId: 'rig:hero', targetRigId: undefined },
    ];
    const filter = { editorKind: 'animation' as const, editorRig: 'rig:hero' };
    const first = searchCatalogPage(catalogue, filter, 1);
    expect(first.assets.map((asset) => asset.id)).toEqual(['e-match']);
    expect(searchCatalogPage(catalogue, filter, 1, first.nextCursor!).assets.map((asset) => asset.id)).toEqual([
      'f-model',
    ]);
    expect(() => searchCatalogPage(catalogue, { ...filter, editorRig: 'rig:other' }, 1, first.nextCursor!)).toThrow();
  });
  it('keeps source-only image kind filters after a card is generated', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.kind = 'sprite';
    card.subkind = 'prop';
    card.previews = {};
    card.provenance['*']!.tool = 'limezu-source-cards@0.1';
    card.source!.files[0]!.path = 'Sheet/hero.png';
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const asset = searchCatalog(catalogue, { kind: 'sheet' }).find((entry) => entry.id === card.id)!;
    expect(asset.previews.thumb).toContain('/media/thumb');
    expect(catalogue.recovered.get(card.id)?.previews.thumb).toContain('Sheet/hero.png');
    card.previews = { thumb: 'reviewed.png', sheet: 'reviewed-sheet.png' };
    const reviewed = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(reviewed.recovered.get(card.id)?.previews).toMatchObject({
      thumb: 'reviewed.png',
      sheet: 'reviewed-sheet.png',
    });
    expect(reviewed.assets.find((entry) => entry.id === card.id)?.previews.sheet).toContain('/media/sheet');
  });

  it('projects sprite playback facts without publishing source file paths', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.sprite = {
      drawn_view: 'side',
      sheet: { frame_w: 16, frame_h: 32, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 4, files: ['private.png'] }],
    };
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(asset.sprite).toEqual({
      sheet: { frame_w: 16, frame_h: 32, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 4 }],
    });
    expect(JSON.stringify(asset.sprite)).not.toContain('private.png');
  });

  it('projects compatible rig identifiers and canonical clip roles', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
    card.rig = { rig_type: 'humanoid', rig_id: 'rig:89200673d97d', joint_count: 23, clips: [] };
    card.anim = { target_rig_id: 'rig:89200673d97d', clips: [{ name: 'Idle_A', duration_s: 1, canonical: 'idle' }] };
    const asset = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]).assets.find((entry) => entry.id === card.id)!;
    expect(asset.rigId).toBe('rig:89200673d97d');
    expect(asset.targetRigId).toBe(asset.rigId);
    expect(asset.clips[0]).toMatchObject({ name: 'Idle_A', canonical: 'idle' });
  });
  it('returns font metadata and rights when searching owned fonts', async () => {
    const cards = await buildIndex(FIXTURE);
    const card = cards.cards.find((item) => item.id.includes('character-orc'))!;
    card.kind = 'ui';
    card.subkind = 'font';
    card.font = { family: 'Example', style: 'Regular', glyph_ranges: [], formats: ['ttf'] };
    const index = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const font = searchCatalog(index, { kind: 'font', use: 'in-game' }).find((item) => item.id === card.id);
    expect(font?.font).toEqual(card.font);
    expect(font?.rights).toMatchObject(card.resolved.rights);
    expect(searchCatalog(index, { kind: 'font', words: 'Example' }).map((item) => item.id)).toContain(card.id);
  });

  it('keeps every catalogued pack, maps cards, and searches by facets and rights', async () => {
    const cards = await buildIndex(FIXTURE);
    const index = buildCatalog(cards, [
      { id: 'kenney-mini-dungeon', title: 'Mini Dungeon', vendor: 'Kenney' },
      { id: 'kenney-music-loops', title: 'Music Loops', vendor: 'Kenney' },
      { id: 'empty-pack', title: 'Empty' },
    ]);
    expect(index.packs.map((pack) => pack.id)).toEqual(
      expect.arrayContaining(['empty-pack', 'kenney-mini-dungeon', 'kenney-music-loops']),
    );
    const orc = index.assets.find((asset) => asset.id.includes('character-orc'))!;
    expect(orc.kind).toBe('model');
    expect(orc.rights).toMatchObject(cards.cards.find((card) => card.id === orc.id)!.resolved.rights);
    expect(orc.previews.thumb).toContain('/media/thumb');
    expect(orc.usedIn).toEqual([]);
    expect(searchCatalog(index, { words: 'orc', kind: 'model' }).map((asset) => asset.id)).toContain(orc.id);
    expect(searchCatalog(index, { words: 'orc', kind: 'music' })).toEqual([]);
    expect(searchCatalog(index, { words: 'orc', use: 'not-a-use' })).toEqual([]);
    expect(index.assets.some((asset) => asset.kind === 'music')).toBe(true);
    expect(index.assets.find((asset) => asset.id.includes('infinite-descent'))?.durationSeconds).toBe(12);
  });

  it('does not count the same broad and detailed collection totals twice', async () => {
    const cards = await buildIndex(FIXTURE);
    const collection = cards.cards.find((card) => card.id.startsWith('t1:kenney-mini-dungeon@'))!;
    collection.collection_info!.counts = { model: 10, 'model/character': 3 };
    const index = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(index.packs[0]!.counts.model).toBe(10);
  });

  it('counts projected card assets when collection summaries omit them', async () => {
    const cards = await buildIndex(FIXTURE);
    const collection = cards.cards.find((card) => card.id.startsWith('t1:kenney-mini-dungeon@'))!;
    collection.collection_info!.counts = {};
    const index = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(index.packs[0]!.counts.model).toBe(2);
  });

  it('includes reference-only map collections alongside packs', async () => {
    const cards = await buildIndex(FIXTURE);
    const catalogue = buildCatalog(cards, []);
    const maps = searchCatalog(catalogue, { kind: 'map' });
    expect(maps.map((asset) => asset.id)).toContain(
      't1:profantasy-cartographers-annual/example-dungeon-01@illustrative',
    );
    expect(maps[0]!.rights.uses).toContain('derive-layout');
    expect(searchCatalog(catalogue, { kind: 'map', use: 'in-game' })).toEqual([]);
  });

  it('searches card descriptions and normalizes plural query words', async () => {
    const cards = await buildIndex(FIXTURE);
    const orc = cards.cards.find((card) => card.id.includes('character-orc'))!;
    orc.describe = { ...orc.describe, description: 'An enchanted lantern', hints: ['caverns'] };
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(searchCatalog(catalogue, { words: 'lanterns cavern' }).map((asset) => asset.id)).toEqual([orc.id]);
  });

  it('keeps draft audio out of ordinary searches', async () => {
    const cards = await buildIndex(FIXTURE);
    const audio = cards.cards.find((card) => card.id.includes('infinite-descent'))!;
    audio.status = 'draft';
    const catalogue = buildCatalog(cards, [{ id: 'kenney-music-loops' }]);
    expect(catalogue.assets.some((asset) => asset.id === audio.id)).toBe(true);
    expect(searchCatalog(catalogue, {}).some((asset) => asset.id === audio.id)).toBe(false);
  });

  it('does not advertise previews for a card with no allowed uses', async () => {
    const cards = await buildIndex(FIXTURE);
    const orc = cards.cards.find((card) => card.id.includes('character-orc'))!;
    orc.resolved.rights.uses = [];
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    expect(catalogue.assets.find((asset) => asset.id === orc.id)?.previews).toEqual({});
  });

  it('keeps character relevance and collection discovery across pages', async () => {
    const cards = await buildIndex(FIXTURE);
    const original = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const parent = cards.collections[original.collection!]!;
    parent.title = 'Needle collection';
    const distractors = Array.from({ length: 12 }, (_, n) => ({
      ...original,
      id: `t1:kenney-mini-dungeon/a-${String(n).padStart(2, '0')}@2.0`,
      title: 'Other prop',
      subkind: 'prop',
      describe: { ...original.describe, description: 'needle' },
    }));
    const character = { ...original, id: 't1:kenney-mini-dungeon/z-needle@2.0', title: 'Needle', subkind: 'character' };
    cards.cards = [parent, ...distractors, character];
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = searchCatalogPage(catalogue, { words: 'needle', use: 'in-game' }, 3, cursor);
      ids.push(...page.assets.map((asset) => asset.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(ids[0]).toBe(character.id);
    expect(ids).toHaveLength(14);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(parent.id);
    const allowedIds = [distractors[11]!.id, distractors[4]!.id];
    const filtered = searchCatalogPage(catalogue, { words: 'needle', use: 'in-game', allowedIds }, 1);
    expect(filtered.assets.map((asset) => asset.id)).toEqual(ids.filter((id) => allowedIds.includes(id)).slice(0, 1));
    expect(filtered.nextCursor).toBeTruthy();
    const next = searchCatalogPage(catalogue, { words: 'needle', use: 'in-game', allowedIds }, 1, filtered.nextCursor!);
    expect(next.assets.map((asset) => asset.id)).toEqual(ids.filter((id) => allowedIds.includes(id)).slice(1));
    expect(
      searchCatalogPage(catalogue, { words: 'needle', kind: 'model', use: 'in-game' }, 20).assets.some(
        (asset) => asset.id === parent.id && asset.kinds?.includes('model'),
      ),
    ).toBe(true);
    expect(
      searchCatalogPage(catalogue, { words: 'needle', kind: 'music', use: 'in-game' }, 20).assets.some(
        (asset) => asset.id === parent.id,
      ),
    ).toBe(false);
  });

  it('promotes matching pack names over generic items while preserving character priority across pages', async () => {
    const cards = await buildIndex(FIXTURE);
    const original = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const parent = cards.collections[original.collection!]!;
    parent.title = 'Tiny Swords';
    const companion = { ...parent, id: 't1:kenney-mini-dungeon/enemy@2.0', title: 'Tiny Swords Enemy Pack' };
    const item = {
      ...original,
      title: 'Tiny toy sword',
      subkind: 'prop',
      describe: { ...original.describe, description: 'tiny sword tiny sword tiny sword tiny sword tiny sword' },
    };
    const character = {
      ...original,
      id: 't1:kenney-mini-dungeon/character@2.0',
      title: 'Tiny Sword',
      subkind: 'character',
    };
    cards.cards = [parent, companion, item, character];
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const first = searchCatalogPage(catalogue, { words: 'tiny swords', use: 'in-game' }, 2);
    const second = searchCatalogPage(catalogue, { words: 'tiny swords', use: 'in-game' }, 2, first.nextCursor!);
    expect(first.assets.map((asset) => asset.id)[0]).toBe(character.id);
    const ids = [...first.assets, ...second.assets].map((asset) => asset.id);
    expect(ids.slice(1, 3)).toEqual(expect.arrayContaining([parent.id, companion.id]));
    expect(ids[3]).toBe(item.id);
  });

  it('keeps collections with no classified kinds searchable', async () => {
    const cards = await buildIndex(FIXTURE);
    const parent = cards.collections['t1:kenney-mini-dungeon@2.0']!;
    parent.title = 'Unclassified collection';
    parent.collection_info!.counts = {};
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const found = searchCatalogPage(catalogue, { words: 'unclassified', use: 'in-game' }, 10).assets;
    expect(found).toContainEqual(
      expect.objectContaining({ id: parent.id, cardType: 'collection', kind: null, kinds: [] }),
    );
  });

  it('keeps sprite searches inclusive of tile and sheet cards', async () => {
    const cards = await buildIndex(FIXTURE);
    const original = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const tile = {
      ...original,
      id: 't1:kenney-mini-dungeon/tile@2.0',
      kind: 'sprite' as const,
      subkind: 'tile' as const,
    };
    const sheet = {
      ...original,
      id: 't1:kenney-mini-dungeon/sheet@2.0',
      kind: 'sprite' as const,
      subkind: 'sheet' as const,
    };
    cards.cards.push(tile, sheet);
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const spriteIds = searchCatalog(catalogue, { kind: 'sprite' }).map((asset) => asset.id);
    expect(spriteIds).toEqual(expect.arrayContaining([tile.id, sheet.id]));
    expect(searchCatalog(catalogue, { kind: 'tile' }).map((asset) => asset.id)).toContain(tile.id);
    expect(searchCatalog(catalogue, { kind: 'tile' }).map((asset) => asset.id)).not.toContain(sheet.id);
  });

  it('narrows by several kinds, styles and types at once so a browser can multi-select', async () => {
    const cards = await buildIndex(FIXTURE);
    const original = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const typed = (name: string, subkind: string) => ({
      ...original,
      id: `t1:kenney-mini-dungeon/${name}@2.0`,
      subkind,
    });
    const hero = typed('hero', 'character/humanoid');
    const road = typed('road', 'road');
    const crate = typed('crate', 'prop');
    cards.cards.push(hero, road, crate);
    const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const ids = (query: Parameters<typeof searchCatalog>[1]) =>
      searchCatalog(catalogue, query).map((asset) => asset.id);
    // Characters + Roads shows both and nothing else.
    expect(ids({ types: ['character', 'road'] })).toEqual(expect.arrayContaining([hero.id, road.id]));
    expect(ids({ types: ['character', 'road'] })).not.toContain(crate.id);
    const page = searchCatalogPage(catalogue, { kinds: ['model'] }, 50);
    expect(page.facets.type).toMatchObject({ character: expect.any(Number), road: 1, prop: expect.any(Number) });
    // A music filter never offers the model types.
    expect(Object.keys(searchCatalogPage(catalogue, { kinds: ['music'] }, 50).facets.type ?? {})).not.toContain('road');
    const models = ids({ kind: 'model' });
    const other = CATALOG_KINDS.find((kind) => kind !== 'model' && ids({ kind }).length)!;
    expect(models.length && other).toBeTruthy();
    expect(new Set(ids({ kinds: ['model', other] }))).toEqual(new Set([...models, ...ids({ kind: other })]));
    const style = catalogue.assets.find((asset) => asset.id === crate.id)!.style!;
    expect(ids({ styles: [style, 'no-such-style'] })).toContain(crate.id);
    expect(ids({ styles: ['no-such-style'] })).toEqual([]);
  });
});

it('filters effective rights before paging without changing result order', async () => {
  const cards = await buildIndex(FIXTURE);
  const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
  const assets = catalogue.assets.filter((asset) => asset.cardType !== 'collection');
  expect(assets.length).toBeGreaterThanOrEqual(2);
  assets[0]!.rights = { ...assets[0]!.rights, uses: ['in-game'], attribution: 'Credit author' };
  assets[1]!.rights = { ...assets[1]!.rights, uses: ['in-game', 'style-reference'], attribution: null };
  assets[0]!.license = 'LicenseRef-restricted';
  assets[1]!.license = 'CC0-1.0';
  const ids = (filter: 'cc0' | 'credit' | 'in-game' | 'no-ai') =>
    searchCatalogPage(catalogue, { rightsFilter: filter }, 100).assets.map((asset) => asset.id);
  expect(ids('no-ai')).toContain(assets[0]!.id);
  expect(ids('no-ai')).not.toContain(assets[1]!.id);
  assets[0]!.rights.uses.push('vision-input');
  expect(ids('no-ai')).not.toContain(assets[0]!.id);
  expect(ids('credit')).toContain(assets[0]!.id);
  expect(ids('credit')).not.toContain(assets[1]!.id);
  expect(ids('cc0')).toContain(assets[1]!.id);
  expect(ids('cc0')).not.toContain(assets[0]!.id);
  expect(ids('in-game')).toEqual(expect.arrayContaining([assets[0]!.id, assets[1]!.id]));
});
