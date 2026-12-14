import { expect, it } from 'vitest';
import { ATLAS_PACK, atlasGroupChoice, isAtlasAsset } from './adjust-atlas';
import { emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';

it('resolves conflicting sets and lets the pack override them', () => {
  const styles = ['one', 'two'].map((id) => ({
    id,
    label: id,
    familyId: 'f',
    views: [],
    packs: [{ id: ATLAS_PACK, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
  }));
  let choices = toggleAdjustChoice(emptyAdjustSelection(), 'set', 'one', 'want');
  choices = toggleAdjustChoice(choices, 'set', 'two', 'avoid');
  expect(atlasGroupChoice(choices, styles)).toBe('avoid');
  choices = toggleAdjustChoice(choices, 'pack', ATLAS_PACK, 'want');
  expect(atlasGroupChoice(choices, styles)).toBe('want');
  expect(isAtlasAsset('t1:angais-pixel-art-atlas/sprites/1@1.4m')).toBe(true);
  expect(isAtlasAsset('t1:other/sprites/1@1.4m')).toBe(false);
});
