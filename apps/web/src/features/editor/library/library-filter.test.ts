import { describe, expect, it } from 'vitest';

import type { EditorLibrary, EditorLibraryItem } from '@ogm/contracts/browser';

import {
  chooseBrowse,
  chooseGroup,
  choosePack,
  filterLibrary,
  finerChips,
  matchesQuery,
  tagChips,
  toggleChip,
  toggleTag,
} from './library-filter';

const item = (
  id: string,
  group: string,
  tag: string,
  pack: string,
  size?: EditorLibraryItem['size'],
  tags?: string[],
) => ({
  id,
  label: id,
  group,
  tag,
  pack,
  ...(size ? { size } : {}),
  ...(tags ? { tags } : {}),
});

const library: EditorLibrary = {
  set: 'smallscaleint',
  groups: [
    { id: 'fences', label: 'Fences' },
    { id: 'nature', label: 'Nature' },
  ],
  packs: [
    { id: 'rural', label: 'Zombie Rural' },
    { id: 'fantasy', label: 'Fantasy' },
  ],
  items: [
    item('Fence A1', 'fences', 'Fence', 'rural', undefined, ['farm', 'modern']),
    item('Fence B1', 'fences', 'Fence', 'rural', undefined, ['farm', 'modern']),
    item('Tree A1', 'nature', 'Tree', 'fantasy', undefined, ['forest', 'medieval']),
    item('Tree B4', 'nature', 'Tree', 'rural', undefined, ['farm', 'forest', 'modern']),
    item('Flora A2', 'nature', 'Flora', 'fantasy'),
  ],
};

describe('library filter', () => {
  it('narrows to fences with one kind chip, so Kevin reaches them in two taps from the closed sheet', () => {
    expect(filterLibrary(library, chooseGroup({ query: '' }, 'fences')).map((piece) => piece.id)).toEqual([
      'Fence A1',
      'Fence B1',
    ]);
  });

  it('offers finer chips only where they split the kind: family words, then packs', () => {
    expect(finerChips(library, { group: 'nature', query: '' })).toEqual([
      { step: 'tag', value: 'Tree', label: 'Tree', count: 2 },
      { step: 'tag', value: 'Flora', label: 'Flora', count: 1 },
      { step: 'pack', value: 'fantasy', label: 'Fantasy', count: 2 },
      { step: 'pack', value: 'rural', label: 'Zombie Rural', count: 1 },
    ]);
    /* Every fence is a Fence from one pack: nothing left to narrow. */
    expect(finerChips(library, { group: 'fences', query: '' })).toEqual([]);
  });

  it('offers a named pack filter when a kind also includes a prefab without a pack', () => {
    const mixed = { ...library, items: [...library.items, item('Prefab fence', 'fences', 'Fence', '')] };
    const filter = { group: 'fences', query: '' };
    expect(finerChips(mixed, filter)).toEqual([{ step: 'pack', value: 'rural', label: 'Zombie Rural', count: 2 }]);
    expect(filterLibrary(mixed, filter).map(({ id }) => id)).toContain('Prefab fence');
  });

  it('combines finer chips across steps and toggles a chip off with a second tap', () => {
    const trees = toggleChip({ group: 'nature', query: '' }, { step: 'tag', value: 'Tree' });
    const ruralTrees = toggleChip(trees, { step: 'pack', value: 'rural' });
    expect(filterLibrary(library, ruralTrees).map((piece) => piece.id)).toEqual(['Tree B4']);
    expect(toggleChip(ruralTrees, { step: 'pack', value: 'rural' })).toEqual(trees);
  });

  it('drops the old kind’s finer chips when the kind changes, and keeps the search', () => {
    expect(chooseGroup({ group: 'nature', tag: 'Tree', pack: 'rural', query: 'a1' }, 'fences')).toEqual({
      group: 'fences',
      query: 'a1',
    });
    expect(chooseGroup({ group: 'fences', query: '' }, 'fences')).toEqual({ group: undefined, query: '' });
  });

  it('searches label, family, pack and kind by word starts', () => {
    const fence = library.items[0]!;
    expect(matchesQuery(fence, 'fen a1')).toBe(true);
    expect(matchesQuery(fence, 'zombie', 'Zombie Rural')).toBe(true);
    expect(matchesQuery(fence, 'ence')).toBe(false);
    expect(filterLibrary(library, { query: 'fantasy' }).map((piece) => piece.id)).toEqual(['Tree A1', 'Flora A2']);
  });

  it('browses by set: a pack first, then its kinds and family words, so one pack reads as its own shelf', () => {
    const bySet = choosePack(chooseBrowse({ group: 'nature', query: 'a' }, 'set'), 'rural');
    expect(bySet).toEqual({ browse: 'set', pack: 'rural', query: 'a' });
    expect(finerChips(library, { ...bySet, query: '' })).toEqual([
      { step: 'group', value: 'fences', label: 'Fences', count: 2 },
      { step: 'group', value: 'nature', label: 'Nature', count: 1 },
      { step: 'tag', value: 'Fence', label: 'Fence', count: 2 },
      { step: 'tag', value: 'Tree', label: 'Tree', count: 1 },
    ]);
    const ruralNature = toggleChip({ ...bySet, query: '' }, { step: 'group', value: 'nature' });
    expect(filterLibrary(library, ruralNature).map((piece) => piece.id)).toEqual(['Tree B4']);
    /* With a kind open, the family words are that kind's only: no Fence chip under Nature. */
    expect(finerChips(library, ruralNature).map((chip) => chip.value)).toEqual(['fences', 'nature']);
    /* No pack chosen yet: nothing finer to offer. */
    expect(finerChips(library, { browse: 'set', query: '' })).toEqual([]);
  });

  it('browses by tags across kinds and packs: tags add up, and a tag every shown piece has is not offered', () => {
    const byTags = chooseBrowse({ query: '' }, 'tags');
    expect(tagChips(library, byTags)).toEqual([
      { value: 'farm', label: 'Farm', count: 3 },
      { value: 'modern', label: 'Modern', count: 3 },
      { value: 'forest', label: 'Forest', count: 2 },
      { value: 'medieval', label: 'Medieval', count: 1 },
    ]);
    const forest = toggleTag(byTags, 'forest');
    expect(filterLibrary(library, forest).map((piece) => piece.id)).toEqual(['Tree A1', 'Tree B4']);
    expect(tagChips(library, forest)).toEqual([
      { value: 'forest', label: 'Forest', count: 2 },
      { value: 'farm', label: 'Farm', count: 1 },
      { value: 'medieval', label: 'Medieval', count: 1 },
      { value: 'modern', label: 'Modern', count: 1 },
    ]);
    const forestFarm = toggleTag(forest, 'farm');
    expect(filterLibrary(library, forestFarm).map((piece) => piece.id)).toEqual(['Tree B4']);
    expect(toggleTag(forestFarm, 'farm')).toEqual(forest);
    /* Kind and pack chips belong to the other views: browsing by tags offers no finer row. */
    expect(finerChips(library, { ...forest, group: 'nature' })).toEqual([]);
  });

  it('finds pieces by their tags in search too', () => {
    expect(filterLibrary(library, { query: 'medi' }).map((piece) => piece.id)).toEqual(['Tree A1']);
  });
});
