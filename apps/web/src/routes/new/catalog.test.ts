import { describe, expect, it } from 'vitest';

import {
  adjustStyleChoices,
  initialVisualPath,
  lookThumbnail,
  pickedLook,
  pickerFamilies,
  setsForFamily,
  styleChoices,
  thumbnailBlobUrl,
  type CatalogFamily,
} from './catalog';

it('constructs a stable blob path only from a valid thumbnail ID', () => {
  const hash = 'a'.repeat(64);
  expect(thumbnailBlobUrl(`sha256:${hash}`)).toBe(`/blobs/sha256/${hash}`);
  expect(thumbnailBlobUrl('https://example.test/image.png')).toBeNull();
  expect(thumbnailBlobUrl(null)).toBeNull();
});

const family: CatalogFamily = {
  id: 'isometric-2d',
  label: 'Isometric 2D',
  views: ['iso', 'follow'],
  creationChoice: true,
  packs: [],
  sets: [
    {
      id: 'public-set',
      label: 'Public set',
      pickerFamilies: ['pixel-art'],
      vendors: ['kenney'],
      traits: {},
      showcase: { stops: [] },
      packs: [
        { id: 'authored', name: 'Authored', thumbnailUrl: '/authored.png', aiGenerated: false },
        { id: 'generated', name: 'Generated', thumbnailUrl: '/generated.png', aiGenerated: true },
      ],
    },
    {
      id: 'licensed-set',
      label: 'Licensed set',
      pickerFamilies: [],
      vendors: ['vendor'],
      traits: {},
      packs: [],
    },
  ],
};

describe('styleChoices', () => {
  it('keeps family packs that are not part of a set available in Adjust', () => {
    const direct = { id: 'direct', name: 'Direct', thumbnailUrl: null, aiGenerated: false };
    const mixed = { ...family, packs: [...family.sets[0]!.packs, direct] };
    const choices = adjustStyleChoices([mixed]);
    expect(choices.find((choice) => choice.id === `family:${family.id}`)?.packs).toEqual([direct]);
    expect(choices.some((choice) => choice.id === family.sets[0]!.id)).toBe(true);
  });
  it('includes all packs from non-creation families in Adjust', () => {
    const nonCreation = { ...family, creationChoice: false };
    expect(styleChoices([nonCreation])).toEqual([]);
    expect(adjustStyleChoices([nonCreation])[0]?.packs.map((pack) => pack.id)).toEqual(['authored', 'generated']);
  });
  it('uses each catalog set as one creation choice', () => {
    expect(styleChoices([family])).toEqual([
      expect.objectContaining({ id: 'public-set', familyId: 'isometric-2d' }),
      expect.objectContaining({ id: 'licensed-set', familyId: 'isometric-2d' }),
    ]);
  });

  it('keeps the saved whole-family Look choice when the family gains its first set', () => {
    const set = { ...family.sets[0]!, creationChoice: false };
    const loose = { id: 'loose', name: 'Loose pack', thumbnailUrl: null, aiGenerated: false };
    const flat: CatalogFamily = {
      ...family,
      id: 'flat-cartoon',
      label: 'Flat cartoon',
      packs: [...set.packs, loose],
      sets: [set],
    };

    expect(styleChoices([flat])).toEqual([expect.objectContaining({ id: flat.id, packs: flat.packs })]);
    expect(setsForFamily([flat], flat.id)).toEqual(styleChoices([flat]));
    expect(adjustStyleChoices([flat])).toEqual([
      expect.objectContaining({ id: set.id, packs: set.packs }),
      expect.objectContaining({ id: `family:${flat.id}`, packs: [loose] }),
    ]);
  });

  it('leaves accessory sets in Adjust when another set is offered in Look', () => {
    const [accessories, world] = family.sets;
    const mixed = { ...family, sets: [{ ...accessories!, creationChoice: false }, world!] };
    const pixel = { ...family, id: 'pixel-art', sets: [] };

    expect(styleChoices([mixed]).map(({ id }) => id)).toEqual([world!.id]);
    expect(setsForFamily([mixed, pixel], pixel.id).map(({ id }) => id)).toEqual([pixel.id]);
    expect(adjustStyleChoices([mixed]).map(({ id }) => id)).toEqual([accessories!.id, world!.id]);
  });

  it('keeps canonical choices unique while exposing picker-family aliases', () => {
    const pixel: CatalogFamily = {
      ...family,
      id: 'pixel-art',
      label: 'Pixel art',
      sets: [],
    };

    expect(styleChoices([pixel, family]).map(({ id }) => id)).toEqual(['pixel-art', 'public-set', 'licensed-set']);
    expect(setsForFamily([pixel, family], 'pixel-art').map(({ id }) => id)).toEqual(['pixel-art', 'public-set']);
  });

  it('resolves a saved set to its current family when an old picker alias has been retired', () => {
    const pixel: CatalogFamily = { ...family, id: 'pixel-art', label: 'Pixel art', sets: [] };
    const oldLook = [family, pixel];
    expect(pickedLook(oldLook, 'public-set', 'pixel-art')).toEqual({ id: 'pixel-art', label: 'Pixel art' });
    const newLook = [{ ...family, sets: family.sets.map((set) => ({ ...set, pickerFamilies: [] })) }, pixel];
    expect(pickedLook(newLook, 'public-set', 'pixel-art')).toEqual({ id: 'isometric-2d', label: 'Isometric' });
    const detailed: CatalogFamily = { ...family, id: 'detailed-low-poly', label: 'Detailed low poly' };
    expect(pickedLook([detailed], 'public-set', 'simple-low-poly')).toEqual({
      id: 'detailed-low-poly',
      label: 'Detailed low poly',
    });
    expect(pickedLook([detailed], 'simple-low-poly')).toEqual({ id: 'detailed-low-poly', label: 'Detailed low poly' });
  });

  it('returns only creation families and uses the picker label for Isometric', () => {
    expect(pickerFamilies([family])).toEqual([expect.objectContaining({ id: 'isometric-2d', label: 'Isometric' })]);
    expect(pickerFamilies([{ ...family, creationChoice: false }])).toEqual([]);
  });

  it('keeps generated packs and their showcase available', () => {
    const choices = setsForFamily([family], 'isometric-2d');
    expect(choices[0]?.packs).toHaveLength(2);
  });
});

// Kevin 2026-12-21 (#3366), Fonts: "have the game image take up only a top corner". No installed pack has a public
// picture, so without the look's own still that corner stays black.
describe('lookThumbnail', () => {
  const look = (id: string, packImage: string | null = null): CatalogFamily => ({
    id,
    label: id,
    views: [],
    creationChoice: true,
    thumbnail: { url: `/api/catalog/style-families/${id}/thumbnail`, aiGenerated: false },
    packs: [{ id: `${id}-pack`, name: id, thumbnailUrl: packImage, aiGenerated: false }],
    sets: [],
  });
  const withSet = (family: CatalogFamily): CatalogFamily => ({
    ...family,
    packs: [],
    sets: [{ id: `${family.id}-set`, label: 'Set', pickerFamilies: [], vendors: [], traits: {}, packs: family.packs }],
  });

  it('shows the chosen look, whether it is a whole look or one of its sets', () => {
    const choices = styleChoices([look('isometric-2d'), look('sketch'), withSet(look('pixel-art'))]);
    const chosen = (id: string) => choices.find((choice) => choice.id === id);

    expect(lookThumbnail([chosen('sketch'), ...choices])).toBe('/api/catalog/style-families/sketch/thumbnail');
    expect(lookThumbnail([chosen('pixel-art-set'), ...choices])).toBe(
      '/api/catalog/style-families/pixel-art/thumbnail',
    );
  });

  it('shows the first look when none was chosen', () => {
    expect(lookThumbnail([undefined, ...styleChoices([look('isometric-2d'), look('sketch')])])).toBe(
      '/api/catalog/style-families/isometric-2d/thumbnail',
    );
    expect(lookThumbnail([undefined])).toBeUndefined();
  });

  it('prefers a picture from the chosen packs', () => {
    expect(lookThumbnail(styleChoices([look('sketch', '/blobs/sketch.webp')]))).toBe('/blobs/sketch.webp');
  });
});

describe('genre suggestions (#1540)', () => {
  const dice = { id: 'dice', name: 'Dice', thumbnailUrl: '/dice.png', aiGenerated: false, tags: ['use:tabletop'] };
  const trees = { id: 'trees', name: 'Trees', thumbnailUrl: '/trees.png', aiGenerated: false, tags: [] };
  const cards = { id: 'cards', name: 'Cards', thumbnailUrl: '/cards.png', aiGenerated: false, tags: ['use:tabletop'] };
  const pixel: CatalogFamily = {
    id: 'pixel-art',
    label: 'Pixel art',
    views: ['side'],
    creationChoice: true,
    packs: [trees],
    sets: [],
  };
  const lowPoly: CatalogFamily = {
    id: 'chunky-low-poly',
    label: 'Chunky low poly',
    views: ['iso'],
    creationChoice: true,
    packs: [],
    sets: [
      { id: 'forest', label: 'Forest', pickerFamilies: [], vendors: ['a'], traits: {}, packs: [trees] },
      { id: 'tabletop', label: 'Tabletop', pickerFamilies: [], vendors: ['b'], traits: {}, packs: [trees, dice] },
    ],
  };
  const flat: CatalogFamily = {
    id: 'flat-cartoon',
    label: 'Flat cartoon',
    views: ['side'],
    creationChoice: true,
    packs: [trees, cards],
    sets: [],
  };
  const all = [pixel, lowPoly, flat];

  it('marks suggested styles in their curated order', () => {
    expect(pickerFamilies(all, ['use:tabletop']).map(({ id }) => id)).toEqual([
      'pixel-art',
      'chunky-low-poly',
      'flat-cartoon',
    ]);
    expect(pickerFamilies(all, ['use:tabletop']).map(({ suggested }) => suggested)).toEqual([false, true, true]);
  });

  it('puts tabletop sets and their tabletop packs first, so the preview shows them', () => {
    const sets = setsForFamily(all, 'chunky-low-poly', ['use:tabletop']);
    expect(sets.map(({ id }) => id)).toEqual(['tabletop', 'forest']);
    expect(sets[0]?.packs.map(({ id }) => id)).toEqual(['dice', 'trees']);
    expect(setsForFamily(all, 'flat-cartoon', ['use:tabletop'])[0]?.packs[0]?.id).toBe('cards');
  });

  it('keeps the curated order when the genre suggests nothing', () => {
    expect(pickerFamilies(all).map(({ id }) => id)).toEqual(['pixel-art', 'chunky-low-poly', 'flat-cartoon']);
    expect(pickerFamilies(all).some(({ suggested }) => suggested)).toBe(false);
    expect(setsForFamily(all, 'chunky-low-poly').map(({ id }) => id)).toEqual(['forest', 'tabletop']);
  });
});

it('opens the visual browser above both Stylized 3D buckets', () => {
  expect(initialVisualPath('stylized-3d')).toEqual(['visual']);
});
