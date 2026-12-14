import { expect, it } from 'vitest';
import { emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';
import { resolveAdjustAssets, resolveWantedAssets } from './adjust-resolve';

it('applies asset and pack choices over sets and deduplicates wanted assets', () => {
  let selection = emptyAdjustSelection();
  selection = toggleAdjustChoice(selection, 'set', 'a', 'want');
  selection = toggleAdjustChoice(selection, 'set', 'b', 'avoid');
  selection = toggleAdjustChoice(selection, 'pack', 'p', 'want');
  selection = toggleAdjustChoice(selection, 'asset', 'exclude', 'avoid');
  selection = toggleAdjustChoice(selection, 'asset', 'include', 'want');
  expect(
    resolveWantedAssets(selection, [
      { id: 'exclude', packId: 'p', setIds: ['a'] },
      { id: 'include', packId: 'q', setIds: ['b'] },
      { id: 'pack', packId: 'p', setIds: ['b'] },
      { id: 'conflict', packId: 'q', setIds: ['a', 'b'] },
      { id: 'split-conflict', packId: 'q', setIds: ['a'] },
      { id: 'split-conflict', packId: 'q', setIds: ['b'] },
      { id: 'set', packId: 'q', setIds: ['a'] },
      { id: 'set', packId: 'q', setIds: ['a'] },
      { id: 'neutral', packId: 'q', setIds: [] },
    ]),
  ).toEqual(['include', 'pack', 'set']);
});

it('returns explicitly avoided assets for removal without touching neutral assets', () => {
  let selection = emptyAdjustSelection();
  selection = toggleAdjustChoice(selection, 'set', 'a', 'avoid');
  selection = toggleAdjustChoice(selection, 'asset', 'override', 'want');
  expect(
    resolveAdjustAssets(selection, [
      { id: 'remove', packId: 'p', setIds: ['a'] },
      { id: 'override', packId: 'p', setIds: ['a'] },
      { id: 'neutral', packId: 'p', setIds: [] },
    ]),
  ).toEqual({ want: ['override'], avoid: ['remove'] });
});
