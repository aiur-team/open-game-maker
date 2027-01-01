import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { cataloguePacks } from '../../routes/catalogue/api';
import type { AssetBrowserImage, AssetBrowserPackFilter } from '../glass/asset-browser/types';
import { asBrowserItem, browserPage, inSsi, packShortLabel, type BrowseParams, type BrowserPage } from './data';

const tabletop = 'use:tabletop';
/** The catalogue API accepts at most this many packs in one request. */
const packLimit = 50;
const previewLimit = 2;

type Context = {
  user?: string;
  gameId?: string;
  browse: BrowseParams;
  first?: BrowserPage;
  enabled: boolean;
  packs: readonly string[];
  onPacksChange(packs: readonly string[]): void;
  tag?: string;
  onTagChange(tag?: string): void;
  packTitle(id: string): string | undefined;
};

/** Every pack of the catalogue, for their names. */
export const usePacks = (user: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['catalogue-packs', user],
    queryFn: ({ signal }) => cataloguePacks(signal),
    enabled,
    staleTime: 300_000,
    retry: false,
  });

/** The packs under the open category, with counts and pictures of what each one adds to the current view. */
export function usePackFilter({
  user,
  gameId,
  browse,
  first,
  enabled,
  packs,
  onPacksChange,
  tag,
  onTagChange,
  packTitle,
}: Context): AssetBrowserPackFilter | undefined {
  const client = useQueryClient();
  const tagged = tag === tabletop;
  // The choices themselves must not shrink as they are picked, or a pick could not be undone.
  const unfiltered = { ...browse, packs: undefined, tag: tagged ? undefined : browse.tag };
  const available = useQuery({
    queryKey: ['asset-browser-packs', user, gameId, unfiltered],
    queryFn: ({ signal }) => browserPage({ ...unfiltered, facetsOnly: true }, undefined, signal),
    enabled: enabled && (tagged || packs.length > 0),
    staleTime: 30_000,
    retry: false,
  });
  const previewKey = JSON.stringify([user, gameId, { ...unfiltered, sort: undefined }]);
  const loadImages = useCallback(
    (id: string, signal: AbortSignal) => {
      const [, , scope] = JSON.parse(previewKey) as [unknown, unknown, BrowseParams];
      return client.fetchQuery({
        queryKey: ['asset-browser-pack-images', previewKey, id],
        queryFn: async () => {
          const page = await browserPage(
            { ...scope, packs: [id], results: true, includeWaveforms: false, limit: previewLimit },
            undefined,
            signal,
          );
          const images = new Map<string, AssetBrowserImage>();
          for (const asset of page.assets) {
            const { image, imageMode } = asBrowserItem(asset);
            // Tracks of one album share its cover, so a stack only holds different pictures.
            if (image) images.set(image, { src: image, mode: imageMode });
          }
          return [...images.values()];
        },
        staleTime: 300_000,
      });
    },
    [client, previewKey],
  );
  const counts = available.data?.packs ?? first?.packs ?? {};
  const title = (id: string) => packTitle(id) ?? id;
  // The server counts packs in the list's own order, and the filter keeps it (NgSoundALandscape.dc.html).
  const ids = Object.keys(counts);
  for (const id of packs) if (!ids.includes(id)) ids.push(id);
  // An editor slot lists its assets from the top, and so does a search.
  if (!(browse.path.length || browse.editorKind || browse.q) || !(tagged || ids.length)) return undefined;
  const withTag = tagged || (ids.length > 1 && !!first?.tags?.[tabletop]);
  const shorten = inSsi(browse.path);
  const total = first?.categories.length
    ? first.categories.reduce((sum, { count }) => sum + count, 0)
    : Object.values(first?.packs ?? {}).reduce((sum, count) => sum + count, 0);
  return {
    label: 'Packs',
    options: [
      ...ids.map((id) => ({
        id,
        label: title(id),
        shortLabel: shorten ? packShortLabel(title(id)) : undefined,
        count: counts[id],
        selected: packs.includes(id),
        artKey: browse.path[0] === 'audio' ? id : undefined,
      })),
      ...(withTag ? [{ id: tabletop, label: 'Tabletop assets', selected: tagged, preview: false }] : []),
    ],
    max: packLimit,
    resultCount: first && (tagged || packs.length) ? total : undefined,
    // A search lists many packs and changes with every word: a picture for each would be a search for each.
    loadImages: browse.q ? undefined : loadImages,
    onChange: (selected) => {
      onPacksChange(selected.filter((id) => id !== tabletop).slice(0, packLimit));
      if (selected.includes(tabletop) !== tagged) onTagChange(tagged ? undefined : tabletop);
    },
  };
}
