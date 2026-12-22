import { ScopeChoices } from '@ogm/contracts/browser';
import { expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { SoundReview } from '../../components/asset-browser/AssetBrowser';
import type { AssetBrowserItem } from '../../components/glass/asset-browser/types';
import { newGameAssetDraftKey, readChatAssets, resetChatAssetDrafts } from '../../features/build-chat/asset-draft';
import { assetPreferences, useNewGameAssetChoices } from './useNewGameAssetChoices';

it('includes visual and sound choices, category reviews and note-only preferences in the planning brief', () => {
  const rated = (item: AssetBrowserItem, review: Pick<SoundReview, 'kind' | 'note'>): SoundReview => ({
    id: item.id,
    name: item.name,
    categoryPath: item.categoryPath,
    ...review,
    item,
    at: '2026-12-20T07:49:36Z',
    pending: false,
  });
  const preferences = assetPreferences(
    [
      { id: 'hero', name: 'Hero' },
      { id: 'rain', name: 'Rain' },
    ],
    {
      hero: rated({ id: 'hero', name: 'Hero' }, { kind: 'avoid' }),
      trees: rated(
        { id: 'category:visual/pixel/trees', name: 'Trees', categoryPath: ['visual', 'pixel', 'trees'] },
        { kind: 'want' },
      ),
      rain: rated({ id: 'rain', name: 'Rain' }, { note: 'For the forest' }),
      stone: rated({ id: 'stone', name: 'Stone' }, { note: 'Use for a bridge' }),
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
