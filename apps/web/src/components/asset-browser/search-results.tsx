import { useRef } from 'react';

import { GlassButton } from '../glass';
import { categoryTitle } from '../glass/asset-browser/category-title';
import type { AssetBrowserFacet } from '../glass/asset-browser/types';
import { type BrowseParams, type BrowserPage } from './data';

/** What a list is about, in any order and whatever the game approved since. A search keeps the list of the last one. */
export const listOf = ([, user, game, browse]: readonly unknown[]) =>
  JSON.stringify([
    user,
    game,
    {
      ...(browse as BrowseParams),
      q: !!(browse as BrowseParams).q,
      sort: undefined,
      allowed: !!(browse as BrowseParams).allowed,
    },
  ]);

/** Whether the list on screen still answers the words before the ones just typed. */
export function useSearching(placeholder: boolean, query: string | undefined): boolean {
  const shown = useRef(query);
  if (!placeholder) shown.current = query;
  return placeholder && shown.current !== query;
}

/** The branches in which a search found something; opening one keeps the words. */
export const foundIn = (
  first: BrowserPage | undefined,
  query: string | undefined,
  path: readonly string[],
  open: (path: string[]) => void,
): AssetBrowserFacet | undefined =>
  query && path.length < 2 && first?.found && first.found.length > 1
    ? {
        label: 'Found in',
        options: first.found.map(({ id, label }) => ({
          id,
          label: categoryTitle(label),
          selected: false,
          onClick: () => open([...path, id]),
        })),
      }
    : undefined;

/** An empty list; one of a game's allowed assets leads to all of them. */
export const NoAssets = ({ onAll }: { onAll?: () => void }) => (
  <p>
    No assets found.{' '}
    {onAll && (
      <GlassButton size="sm" onClick={onAll}>
        Browse all
      </GlassButton>
    )}
  </p>
);
