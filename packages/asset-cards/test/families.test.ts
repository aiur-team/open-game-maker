import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { beforeAll, describe, expect, it } from 'vitest';

import { recompute } from '../src/families-coverage.js';
import {
  StyleFamiliesSchema,
  StyleFamilySchema,
  buildIndex,
  computeCoverage,
  familyFor,
  isCreationChoice,
  loadFamilies,
  packsOfFamily,
  setFor,
  writeFamilies,
  type CardIndex,
  type StyleFamily,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';

const CATALOG_IDS = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/catalog-ids.json', import.meta.url)), 'utf8'),
) as string[];
const SEEDS = fileURLToPath(new URL('../../../scripts/assets/data/collection_tags.jsonl', import.meta.url));
const ASSETS_ROOT = loadEnv('gm', { OGM_ASSETS_ROOT: { kind: 'path', required: false } }).OGM_ASSETS_ROOT;
const HOST_CATALOG = ASSETS_ROOT ? join(ASSETS_ROOT, 'catalog.json') : undefined;
const SMALLSCALEINT_PACKS = [
  'smallscaleint-2d-animals-mega-pack-1',
  'smallscaleint-2d-character-knight',
  'smallscaleint-2d-character-pack-1',
  'smallscaleint-2d-character-pack-2',
  'smallscaleint-2d-demons-topdown-assetpack',
  'smallscaleint-2d-desert-fantasy-tileset',
  'smallscaleint-2d-dungeon-tileset',
  'smallscaleint-2d-hd-barbarian-pack-1',
  'smallscaleint-2d-hd-character-knight',
  'smallscaleint-2d-hd-character-pack-1',
  'smallscaleint-2d-hd-enemy-pack-1',
  'smallscaleint-2d-hd-undead-pack-1',
  'smallscaleint-2d-hd-zombie-individual-sprites',
  'smallscaleint-2d-hd-zombie-interior-tiles',
  'smallscaleint-2d-hd-zombie-pack-1',
  'smallscaleint-2d-hd-zombie-rural-tileset',
  'smallscaleint-2d-orcs-and-goblins-topdown',
  'smallscaleint-2d-projectiles-character-pack-1',
  'smallscaleint-2d-projectiles-character-pack-2',
  'smallscaleint-2d-topdown-archer-character',
  'smallscaleint-2d-zombie-pack-2-top-down',
  'smallscaleint-fantasy-tileset-2d-isometric',
  'smallscaleint-free-character-16-bit-thug-outlined',
  'smallscaleint-free-character-hd-survivor-w-bike',
  'smallscaleint-knight-demo-character',
  'smallscaleint-projectiles-2d-hd-character-pack-1',
  'smallscaleint-projectiles-barbarian-pack-hd',
].sort();

// A family holding exactly the packs a test names: the base family's sets (now Kenney's own packs) are dropped.
const family = (overrides: Partial<StyleFamily>): StyleFamily => ({ ...loadFamilies()[0], sets: [], ...overrides });

let index: CardIndex;
beforeAll(async () => {
  index = await buildIndex(FIXTURE);
});

describe('style-families.json', () => {
  it('offers the eight approved looks, in order, with exact curated pack counts', () => {
    expect(loadFamilies().map((f) => [f.id, f.label, packsOfFamily(f).length, f.creation_choice])).toEqual([
      ['isometric-2d', 'Isometric', 53, true],
      ['pixel-art', 'Pixel art', 60, true],
      ['chunky-low-poly', 'Chunky low poly', 80, true],
      ['detailed-low-poly', 'Detailed low poly', 14, true],
      ['stylized-3d', 'Stylized 3D', 13, true],
      ['photoreal', 'Realistic 3D', 28, true],
      ['flat-cartoon', 'Flat cartoon', 100, true],
      ['sketch', 'Sketch', 6, true],
    ]);
    expect(isCreationChoice('simple-low-poly')).toBe(false);
    expect(isCreationChoice('any')).toBe(false);
  });

  it('names only packs the catalog holds (checked-in id list)', () => {
    const known = new Set(CATALOG_IDS);
    expect(
      loadFamilies()
        .flatMap(packsOfFamily)
        .filter((id) => !known.has(id)),
    ).toEqual([]);
  });

  it.skipIf(!HOST_CATALOG || !existsSync(HOST_CATALOG))('names only packs this host catalog holds', () => {
    const catalog = JSON.parse(readFileSync(HOST_CATALOG as string, 'utf8')) as { packs: { id: string }[] };
    const known = new Set(catalog.packs.map((pack) => pack.id));
    expect(
      loadFamilies()
        .flatMap(packsOfFamily)
        .filter((id) => !known.has(id)),
    ).toEqual([]);
  });

  it('maps a pack to its family', () => {
    expect(familyFor('kenney-tiny-dungeon')).toBe('pixel-art');
    expect(familyFor('kenney-mini-dungeon')).toBe('chunky-low-poly');
    expect(familyFor('kenney-music-loops')).toBeUndefined();
  });

  it('groups the Tiny Swords companion packs in Drawn under the existing set ID', () => {
    for (const id of ['pixelfrog-tiny-swords', 'pixelfrog-tiny-swords-enemy', 'pixelfrog-tiny-swords-warfare']) {
      expect(familyFor(id)).toBe('pixel-art');
      expect(setFor(id)?.id).toBe('pixelfrog-tiny-swords');
    }
  });

  it('groups compatible packs into trait-defined sets instead of vendor catalogues', () => {
    const kaykit = setFor('kaykit-adventurers');
    expect(kaykit).toMatchObject({
      id: 'kaykit',
      vendors: ['kaykit'],
      traits: expect.objectContaining({
        polycount_band: 'mobile-friendly low-poly, measured per model',
        texture_style: 'flat palette atlases with clean colour blocks',
      }),
    });
    expect(setFor('kaykit-mixed-bag-2')?.id).toBe('kaykit');
    expect(kaykit?.packs.find((pack) => pack.id === 'kaykit-adventurers')?.compatible_with).toEqual([
      'kenney-animated-characters-bundle',
      'synty-polygon-viking-realm',
    ]);
    expect(kaykit?.packs.find((pack) => pack.id === 'kaykit-prototype-bits')?.compatible_with).toEqual([
      'kenney-prototype-kit',
      'synty-polygon-prototype',
    ]);
    expect(kaykit?.packs.find((pack) => pack.id === 'kaykit-skeletons')?.compatible_with).toEqual([
      'quaternius-ultimate-monsters',
    ]);
    expect(setFor('kenney-tiny-dungeon')?.id).toBe('kenney-tiny');
    expect(setFor('angais-pixel-art-atlas')).toMatchObject({
      id: 'angais-pixel-art-atlas',
      vendors: ['angais'],
      traits: expect.objectContaining({ tile_grid: '16x16 px', palette: 'varied per subject' }),
    });
    expect(setFor('kenney-tiny-town')?.id).toBe('kenney-tiny');
    expect(setFor('kenney-pixel-platformer')?.id).toBe('kenney-pixel-platformer');
    expect(setFor('limezu-modern-interiors')).toMatchObject({
      id: 'limezu-modern',
      vendors: ['limezu'],
      traits: expect.objectContaining({ tile_grid: '16x16 px', perspective: 'topdown' }),
    });
    expect(setFor('limezu-modern-interiors')?.packs).toContainEqual(
      expect.objectContaining({ id: 'limezu-modern-interiors' }),
    );
    expect(setFor('limezu-modern-farm')?.id).toBe('limezu-modern');
    expect(
      setFor('limezu-modern-farm')?.packs.find((pack) => pack.id === 'limezu-modern-farm')?.compatible_with,
    ).toEqual(['limezu-modern-interiors', 'limezu-modern-exteriors', 'limezu-modern-user-interface']);
  });

  // Kevin 2026-12-10: Kenney low-poly 3D packs that match Kenney Mini Dungeon are one style set. The colormap atlas
  // is the measured line between that look and Kenney's earlier, retro and character kits, which stay in sets of their own
  // so a game built on Mini Dungeon is never steered toward a kit that looks different.
  it('groups the Kenney colormap kits with Mini Dungeon and keeps the other Kenney 3D lines apart', () => {
    const colormap = setFor('kenney-mini-dungeon');
    expect(colormap?.id).toBe('kenney-colormap');
    expect(colormap?.traits.texture_style).toContain('colormap');
    expect(colormap?.packs.map((pack) => pack.id)).toEqual(
      expect.arrayContaining(['kenney-mini-characters', 'kenney-modular-cave-kit', 'kenney-graveyard-kit']),
    );
    expect(setFor('kenney-nature-kit-classic')?.id).toBe('kenney-3d-classic');
    expect(setFor('kenney-retro-fantasy-kit')?.id).toBe('kenney-retro-3d');
    expect(setFor('kenney-animated-characters-survivors')?.id).toBe('kenney-animated-characters');
    expect(setFor('kenney-blocky-characters')?.id).toBe('kenney-blocky-characters');
    const chunky = loadFamilies().find((f) => f.id === 'chunky-low-poly')!;
    const kenney = packsOfFamily(chunky).filter((id) => id.startsWith('kenney-'));
    expect(kenney.length).toBeGreaterThanOrEqual(54);
    const unset = kenney.filter((id) => setFor(id) === undefined);
    expect(unset).toEqual([]);
  });

  it('registers every imported SmallScaleInt pack in one measured isometric set', () => {
    const set = setFor('smallscaleint-fantasy-tileset-2d-isometric');
    expect(set?.id).toBe('smallscaleint');
    expect(set?.packs.map((pack) => pack.id).sort()).toEqual(
      [...SMALLSCALEINT_PACKS, 'smallscaleint-2d-dinosaurs-pack-1', 'smallscaleint-2d-hd-zombie-city-tileset'].sort(),
    );
    expect(set?.picker_families).toBeUndefined();
    expect(set?.showcase_pack).toBe('smallscaleint-fantasy-tileset-2d-isometric');
    expect(set?.traits).toMatchObject({ perspective: 'isometric 2:1' });
    expect(set?.previews).toEqual({
      specimen: 'sets/smallscaleint/specimen.png',
      trailer: 'sets/smallscaleint/trailer.mp4',
      diorama: {
        fantasy: 'sets/smallscaleint/diorama.fantasy.256.png',
        'modern-zombie': 'sets/smallscaleint/diorama.modern-zombie.256.png',
        creatures: 'sets/smallscaleint/diorama.creatures.256.png',
      },
      loop: {
        fantasy: 'sets/smallscaleint/diorama.fantasy.256.gif',
        'modern-zombie': 'sets/smallscaleint/diorama.modern-zombie.256.gif',
        creatures: 'sets/smallscaleint/diorama.creatures.256.gif',
      },
    });
  });

  it('keeps realistic and stylized scenery in their approved families', () => {
    const realistic = loadFamilies().find((f) => f.id === 'photoreal')!;
    const stylized = loadFamilies().find((f) => f.id === 'stylized-3d')!;
    expect(setFor('leartes-gothic-cathedral')?.id).toBe('realistic-3d-fantasy');
    expect(setFor('leartes-stylized-ancient-athens')?.id).toBe('stylized-3d-fantasy');
    expect(setFor('hivemind-glimvale')?.id).toBe('stylized-3d-fantasy');
    expect(setFor('leartes-sourwood-trees')?.id).toBe('stylized-nature');
    expect(setFor('leartes-favela')?.id).toBe('leartes-cosmos');
    expect(setFor('quaternius-universal-base-characters')?.id).toBe('quaternius-ual-fantasy');
    expect(familyFor('synty-simple-buildings')).toBe('detailed-low-poly');
    expect(familyFor('leartes-minipoly-modern-island-city')).toBe('detailed-low-poly');
    expect(familyFor('quaternius-universal-base-characters')).toBe(stylized.id);
    expect(realistic.coverage.characters).toBe(false);
    expect(realistic.creation_choice).toBe(true);
  });

  // The collection seeds predate curated look classifications for the Kenney kits.
  it('agrees with the collection_tags.jsonl seeds except the known Kenney 3D split', () => {
    const seeds = readFileSync(SEEDS, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string; sf: string });
    const unexpected = seeds
      .map(({ id, sf }) => ({ id, seed: sf, file: familyFor(id) }))
      .filter(({ seed, file }) => file && file !== seed)
      .filter(
        ({ id, seed, file }) => !(id.startsWith('kenney-') && seed === 'simple-low-poly' && file === 'chunky-low-poly'),
      );
    expect(unexpected).toEqual([]);
  });
});

describe('StyleFamilySchema', () => {
  it('refuses a creation choice without props, and accepts it once offered no longer', () => {
    const coverage = { characters: true, environment: true, props: false, ui: true, sfx: true, music: true };
    expect(StyleFamilySchema.safeParse(family({ coverage, creation_choice: true })).success).toBe(false);
    expect(StyleFamilySchema.safeParse(family({ coverage, creation_choice: false })).success).toBe(true);
  });

  it('refuses a pack listed in two families and a missing family', () => {
    const families = loadFamilies();
    const twice = families.map((f, i) =>
      i === 1 ? { ...f, packs: { ...f.packs, extras: [...f.packs.extras, 'kenney-mini-dungeon'] } } : f,
    );
    expect(StyleFamiliesSchema.safeParse(twice).success).toBe(false);
    expect(StyleFamiliesSchema.safeParse(families.slice(1)).success).toBe(false);
  });

  it('refuses duplicate set ids and sets without measured traits', () => {
    const families = loadFamilies();
    const duplicate = families.map((f, i) =>
      i === 0 ? { ...f, sets: [{ ...families.find((other) => other.id === 'pixel-art')!.sets[0]! }] } : f,
    );
    expect(StyleFamiliesSchema.safeParse(duplicate).success).toBe(false);
    const pixel = families.find((f) => f.id === 'pixel-art')!;
    const unmeasured = families.map((f) =>
      f.id === 'pixel-art'
        ? { ...f, sets: [{ ...pixel.sets[0]!, traits: { judgment: 'looked compatible' } }, ...pixel.sets.slice(1)] }
        : f,
    );
    expect(StyleFamiliesSchema.safeParse(unmeasured).success).toBe(false);
  });

  it('refuses set previews when a world is missing its still or loop', () => {
    const families = structuredClone(loadFamilies());
    const previews = families
      .find((entry) => entry.id === 'isometric-2d')!
      .sets.find((set) => set.id === 'smallscaleint')!.previews!;
    delete previews.loop.creatures;
    expect(StyleFamiliesSchema.safeParse(families).success).toBe(false);
  });

  it('refuses traversal segments in set preview paths', () => {
    const families = structuredClone(loadFamilies());
    families
      .find((entry) => entry.id === 'isometric-2d')!
      .sets.find((set) => set.id === 'smallscaleint')!.previews!.specimen = 'sets/../private.png';

    expect(StyleFamiliesSchema.safeParse(families).success).toBe(false);
  });

  it('refuses traversal segments in a set trailer path', () => {
    const families = structuredClone(loadFamilies());
    families
      .find((entry) => entry.id === 'isometric-2d')!
      .sets.find((set) => set.id === 'smallscaleint')!.previews!.trailer = 'sets/../private.mp4';

    expect(StyleFamiliesSchema.safeParse(families).success).toBe(false);
  });

  it('refuses unknown picker-family aliases', () => {
    const families = structuredClone(loadFamilies());
    Object.assign(
      families.find((entry) => entry.id === 'isometric-2d')!.sets.find((set) => set.id === 'smallscaleint')!,
      { picker_families: ['realistic-pbr'] },
    );

    expect(StyleFamiliesSchema.safeParse(families).success).toBe(false);
  });

  it('allows an advisory compatibility link to a known pack outside the set', () => {
    const families = loadFamilies();
    const linked = families.map((f) =>
      f.id === 'pixel-art'
        ? {
            ...f,
            sets: f.sets.map((set) =>
              set.id === 'kenney-tiny'
                ? {
                    ...set,
                    packs: set.packs.map((pack, index) =>
                      index === 0 ? { ...pack, compatible_with: ['kenney-pixel-platformer'] } : pack,
                    ),
                  }
                : set,
            ),
          }
        : f,
    );
    expect(StyleFamiliesSchema.safeParse(linked).success).toBe(true);
  });

  it('refuses advisory compatibility links to the same or an unknown pack', () => {
    const self = loadFamilies()
      .find((f) => f.id === 'pixel-art')!
      .sets.find((set) => set.id === 'kenney-tiny')!.packs[0]!.id;
    const withLink = (target: string) =>
      loadFamilies().map((f) =>
        f.id === 'pixel-art'
          ? {
              ...f,
              sets: f.sets.map((set) =>
                set.id === 'kenney-tiny'
                  ? {
                      ...set,
                      packs: set.packs.map((pack, index) =>
                        index === 0 ? { ...pack, compatible_with: [target] } : pack,
                      ),
                    }
                  : set,
              ),
            }
          : f,
      );
    expect(StyleFamiliesSchema.safeParse(withLink(self)).success).toBe(false);
    expect(StyleFamiliesSchema.safeParse(withLink('missing-pack')).success).toBe(false);
  });
});

describe('computeCoverage', () => {
  const miniDungeon = family({ packs: { primary: ['kenney-mini-dungeon'], extras: [] } });
  const assetsOnly = () => ({ ...index, cards: index.cards.filter((card) => card.card_type === 'asset') });

  it('measures what the pack cards hold; any-family in-game music supplies music', () => {
    expect(computeCoverage(assetsOnly(), miniDungeon)).toEqual({
      characters: true,
      environment: true,
      props: false,
      ui: false,
      // every fixture SFX card lacks in-game rights (vision-input only, quarantined, or no collection)
      sfx: false,
      music: true,
    });
  });

  it('marks characters false when the only character card is removed', () => {
    const cards = assetsOnly().cards.filter((card) => card.id !== 't1:kenney-mini-dungeon/character-orc@2.0');
    expect(computeCoverage({ ...index, cards }, miniDungeon).characters).toBe(false);
  });

  it('ignores quarantined and rejected cards, and cards in a quarantined collection', () => {
    const orc = 't1:kenney-mini-dungeon/character-orc@2.0';
    const only = (status: 'quarantined' | 'rejected') => ({
      ...index,
      cards: assetsOnly().cards.map((card) => (card.id === orc ? { ...card, status } : card)),
    });
    expect(computeCoverage(only('quarantined'), miniDungeon).characters).toBe(false);
    expect(computeCoverage(only('rejected'), miniDungeon).characters).toBe(false);
    const collection = index.collections['t1:kenney-mini-dungeon@2.0'];
    const quarantined = {
      ...assetsOnly(),
      collections: { ...index.collections, [collection.id]: { ...collection, status: 'quarantined' as const } },
    };
    expect(computeCoverage(quarantined, miniDungeon).characters).toBe(false);
  });

  it('reads a collection card counts and curated family_coverage', () => {
    expect(computeCoverage(index, miniDungeon).props).toBe(true);
    const collections = index.cards.filter((card) => card.card_type === 'collection');
    const torchPack = family({ packs: { primary: ['synty-polygon-goblin-war-camp'], extras: [] } });
    expect(computeCoverage({ ...index, cards: collections }, torchPack).props).toBe(false);
    expect(computeCoverage(index, torchPack).props).toBe(true);
  });

  it('counts any-family cards only for sfx/music, and only cards with in-game rights', () => {
    const inGame = (card: CardIndex['cards'][number]) => ({
      ...card,
      resolved: { ...card.resolved, rights: { ...card.resolved.rights, uses: ['in-game' as const] } },
    });
    const tiny = family({ packs: { primary: ['kenney-tiny-dungeon'], extras: [] } });
    const denied = {
      ...index,
      cards: index.cards.map((card) =>
        card.id.includes('kenney-tiny-dungeon')
          ? { ...card, resolved: { ...card.resolved, rights: { ...card.resolved.rights, uses: [] } } }
          : card,
      ),
    };
    expect(computeCoverage(denied, tiny).characters).toBe(false);
    const granted = { ...index, cards: index.cards.map(inGame) };
    expect(computeCoverage(granted, tiny)).toEqual({
      characters: true,
      environment: false,
      props: false,
      ui: false,
      sfx: true,
      music: true,
    });
  });
});

describe('families:coverage recompute', () => {
  it('fails a creation choice whose packs lost props', () => {
    const offered = family({
      id: 'pixel-art',
      packs: { primary: ['kenney-tiny-dungeon'], extras: [] },
      creation_choice: true,
    });
    const families = loadFamilies().map((f) => (f.id === 'pixel-art' ? offered : f));
    const { families: next, failures } = recompute(index, families);
    expect(next.find((f) => f.id === 'pixel-art')?.coverage.props).toBe(false);
    expect(failures.some((line) => line.startsWith('pixel-art: creation_choice'))).toBe(true);
  });

  it('validates before writing a family file', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'families-write-')), 'style-families.json');
    writeFamilies(loadFamilies(), path);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(loadFamilies());

    expect(() => writeFamilies(loadFamilies().slice(1), path)).toThrow(/isometric-2d must appear once/);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(loadFamilies());
  });
});

it('keeps collection discovery style families aligned with the family registry', () => {
  const schema = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../contracts/schemas/asset-card.schema.json', import.meta.url)), 'utf8'),
  ) as { properties: { style_family: { enum: string[] } } };
  expect([...schema.properties.style_family.enum].sort()).toEqual(
    loadFamilies()
      .map((family) => family.id)
      .concat('simple-low-poly')
      .sort(),
  );
});
