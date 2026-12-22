import { useQuery } from '@tanstack/react-query';

import { browserPage, type BrowseParams } from './data';

const effects = ['vfx'];

/** New Game opens one look under Visual. Effects have a branch of their own, so that is the second place it may go. */
export function browserRoot(home: readonly string[], path: readonly string[]): readonly string[] {
  return home[0] === 'visual' && path[0] === effects[0] ? effects : home;
}

/** The effects branch as a category beside those of the look New Game opened. */
export function useEffectsBranch(
  home: readonly string[],
  { path, kinds, use, results }: BrowseParams,
  user: string | undefined,
) {
  const input: BrowseParams = { path: [], kinds, use };
  const enabled = home[0] === 'visual' && !results && path.join('/') === home.join('/');
  const page = useQuery({
    queryKey: ['asset-browser-effects', user, input],
    queryFn: ({ signal }) => browserPage(input, undefined, signal),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
  return enabled ? page.data?.categories.filter(({ id }) => id === effects[0]) : undefined;
}
