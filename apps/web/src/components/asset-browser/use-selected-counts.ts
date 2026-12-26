import { useQuery } from '@tanstack/react-query';

import type { AssetBrowserItem } from '../glass/asset-browser/types';
import { onlyThese, placedIn, type AssetGroup, type Place } from './asset-groups';
import { browserPage, type BrowseParams } from './data';

type Options = {
  selected: readonly AssetBrowserItem[];
  browse: BrowseParams;
  /** The open view. */
  view: Place;
  placeOf(id: string): Place | undefined;
  /** Whether the view lists categories; undefined until it has loaded. */
  hasCategories?: boolean;
};

/**
 * How many selected assets each category and album of the open view holds. A selection can come from another level, a
 * search or a filter, so the server counts what the browser cannot place itself.
 */
export function useSelectedCounts({ selected, browse, view, placeOf, hasCategories }: Options) {
  const unplaced = ({ id }: AssetBrowserItem) => {
    const place = placeOf(id);
    const here = placedIn(place, view);
    // Selected from this very list, which does not say in which of its categories.
    return here === undefined || (here && hasCategories && place?.path.length === view.path.length);
  };
  const input = onlyThese(browse, selected);
  const { data } = useQuery({
    queryKey: ['asset-browser-selected', view, input],
    queryFn: ({ signal }) =>
      browserPage(
        { ...input, includeWaveforms: false, facetsOnly: hasCategories ? undefined : true },
        undefined,
        signal,
      ),
    enabled: hasCategories !== undefined && !!input.allowed?.ids.length && selected.some(unplaced),
    staleTime: 30_000,
    retry: false,
  });
  /** Undefined until the server has counted. */
  return ({ path, packId }: AssetGroup): number | undefined => {
    if (!data) return undefined;
    if (packId) return data.packs[packId] ?? 0;
    if (path.length > view.path.length) return data.categories.find(({ id }) => id === path.at(-1))?.count ?? 0;
    return Object.values(data.packs).reduce((sum, count) => sum + count, 0);
  };
}
