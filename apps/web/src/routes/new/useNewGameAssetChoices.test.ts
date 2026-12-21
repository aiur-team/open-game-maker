import { ScopeChoices } from '@ogm/contracts/browser';
import { expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { newGameAssetDraftKey, readChatAssets, resetChatAssetDrafts } from '../../features/build-chat/asset-draft';
import { assetPreferences, useNewGameAssetChoices } from './useNewGameAssetChoices';

it('includes visual and sound choices, category reviews and note-only preferences in the planning brief', () => {
  const at = '2026-12-20T07:49:36Z';
  const preferences = assetPreferences(
    [
      { id: 'hero', name: 'Hero' },
      { id: 'rain', name: 'Rain' },
    ],
    {
      hero: { id: 'hero', name: 'Hero', kind: 'avoid', at, pending: false },
      trees: {
        id: 'category:visual/pixel/trees',
        name: 'Trees',
        categoryPath: ['visual', 'pixel', 'trees'],
        kind: 'want',
        at,
        pending: false,
      },
      rain: { id: 'rain', name: 'Rain', note: 'For the forest', at, pending: false },
      stone: { id: 'stone', name: 'Stone', note: 'Use for a bridge', at, pending: false },
    },
  );
  expect(preferences).toEqual([
    { id: 'hero', name: 'Hero', review: 'avoid' },
    { id: 'rain', name: 'Rain', review: 'want', note: 'For the forest' },
    { id: 'category:visual/pixel/trees', name: 'Trees', categoryPath: ['visual', 'pixel', 'trees'], review: 'want' },
    { id: 'stone', name: 'Stone', note: 'Use for a bridge' },
  ]);
  expect(ScopeChoices.shape.assetPreferences.parse(preferences)).toEqual(preferences);
});

it('clears previous visual choices and staged attachments when the look changes', () => {
  const { result } = renderHook(() => useNewGameAssetChoices());
  const hero = { id: 'hero', name: 'Hero' };
  const music = { id: 'music', name: 'Music' };
  act(() => {
    result.current.setAssetPicks([hero]);
    result.current.setSoundPicks([music]);
    result.current.rate(false, [hero], 'want');
    result.current.attach(false, [hero]);
    result.current.attach(true, [music]);
  });
  act(() => result.current.clearVisual());
  expect(result.current.preferences).toEqual([{ id: 'music', name: 'Music', review: 'want' }]);
  expect(readChatAssets(newGameAssetDraftKey).map(({ id }) => id)).toEqual(['music']);
  resetChatAssetDrafts();
});
