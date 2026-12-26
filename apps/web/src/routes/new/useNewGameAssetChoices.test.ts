import { ScopeChoices } from '@ogm/contracts/browser';
import { createElement, type PropsWithChildren } from 'react';
import { afterEach, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { DraftRating } from '../../components/asset-browser/use-asset-ratings';
import type { AssetBrowserItem } from '../../components/glass/asset-browser/types';
import { wizardMemory, WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { assetPreferences, useNewGameAssetChoices } from './useNewGameAssetChoices';

afterEach(() => sessionStorage.clear());

it('includes visual and sound choices, category reviews and note-only preferences in the planning brief', () => {
  const rated = (item: AssetBrowserItem, review: Pick<DraftRating, 'kind' | 'note'>): DraftRating => ({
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

it('clears previous visual choices when the look changes', () => {
  const { result } = renderHook(() => useNewGameAssetChoices());
  const hero = { id: 'hero', name: 'Hero' };
  const music = { id: 'music', name: 'Music' };
  act(() => {
    result.current.setAssetPicks([hero]);
    result.current.setSoundPicks([music]);
    result.current.rate(false, [hero], 'want');
    result.current.setAssetVote('avoid');
  });
  act(() => result.current.clearVisual());
  expect(result.current.preferences).toEqual([{ id: 'music', name: 'Music', review: 'want' }]);
  // Otherwise the next asset checked in the new look would be turned down with it.
  expect(result.current.assetVote).toBeUndefined();
});

// The brief and the finished game are made from these, so a refresh that lost them would make a different game (#3257).
it('brings back the picks and ratings of both asset steps after a refresh', () => {
  const visit = () => {
    const memory = wizardMemory('creator', true);
    return renderHook(() => useNewGameAssetChoices(), {
      wrapper: ({ children }: PropsWithChildren) =>
        createElement(WizardMemoryContext.Provider, { value: memory }, children),
    });
  };
  const { result, unmount } = visit();
  act(() => {
    result.current.setAssetPicks([{ id: 'hero', name: 'Hero' }]);
    result.current.setSoundPicks([{ id: 'music', name: 'Music' }]);
    result.current.rate(false, [{ id: 'trees', name: 'Trees' }], 'avoid');
    result.current.rate(true, [{ id: 'rain', name: 'Rain' }], undefined, 'For the forest');
    result.current.setSoundVote(null);
  });
  unmount();
  const { preferences, soundVote } = visit().result.current;
  expect(preferences).toEqual([
    { id: 'hero', name: 'Hero', review: 'want' },
    { id: 'music', name: 'Music', review: 'want' },
    { id: 'trees', name: 'Trees', review: 'avoid' },
    { id: 'rain', name: 'Rain', note: 'For the forest' },
  ]);
  // A thumb that waits to take a rating away.
  expect(soundVote).toBeNull();
});

it('wants a whole category in the brief, but shows only single assets to the logo', () => {
  const { result } = renderHook(() => useNewGameAssetChoices());
  const crowd = { id: 'category:visual/pixel/crowd', name: 'Crowd', categoryPath: ['visual', 'pixel', 'crowd'] };
  act(() =>
    result.current.setAssetPicks([
      { id: 'hero', name: 'Hero' },
      { ...crowd, count: 620 },
    ]),
  );
  expect(result.current.preferences).toEqual([
    { id: 'hero', name: 'Hero', review: 'want' },
    { ...crowd, review: 'want' },
  ]);
  expect(result.current.visualWants).toEqual([{ id: 'hero', name: 'Hero' }]);
});
