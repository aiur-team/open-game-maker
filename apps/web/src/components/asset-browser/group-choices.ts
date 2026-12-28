import type {
  AssetBrowserAlbum,
  AssetBrowserCategory,
  AssetBrowserItem,
  AssetBrowserReview,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import type { AssetGroup } from './asset-groups';
import { categoryItem } from './browser-categories';
import { shared } from './local-reviews';
import type { useAssetRatings } from './use-asset-ratings';
import type { useAssetSelection } from './use-asset-selection';

type Options = {
  selection: ReturnType<typeof useAssetSelection>;
  ratings: ReturnType<typeof useAssetRatings>;
  /** The most assets one selection can hold. */
  limit: number;
  /** Whether a search or a filter leaves something out, which a rating of the whole category would not. */
  filtered: boolean;
  /** False where only one asset fits. */
  takesMany: boolean;
};

/** Selecting and rating a whole category or album. */
export function groupChoices({ selection, ratings, limit, filtered, takesMany }: Options) {
  /** What stands for a whole category in the selection, where it holds too many assets to select one by one. */
  function wholeOf(count: number, path: readonly string[], title: string, sample?: AssetBrowserItem) {
    if (count <= limit || filtered || !ratings.ratesCategories) return undefined;
    return { ...categoryItem(path, title, sample), count };
  }
  /** Rates each asset in a group. */
  function reviewEach(group: AssetGroup, review: AssetBrowserReview): AssetBrowserReview {
    /* A group has a rating of its own once every asset in it is known. */
    const rated = [...(selection.knownIds(group) ?? [])].map((id) => ratings.ratingOf({ id, packId: group.packId }));
    return {
      ...review,
      vote: shared(rated.map(({ vote }) => vote)),
      note: shared(rated.map(({ note }) => note)),
      onApply: (vote: AssetBrowserVote | null | undefined, note?: string) =>
        selection.withGroup(group, (items) => ratings.apply([...items.values()], vote, note)),
    };
  }

  function category(path: readonly string[], { count, label }: AssetBrowserCategory, item: AssetBrowserItem) {
    const group: AssetGroup = {
      path,
      count,
      items: [],
      whole: wholeOf(count, path, label) && { ...item, categoryPath: path, count },
    };
    const state = selection.groupState(group);
    const review = ratings.describe([item], label);
    const canRate = ratings.ratesCategories || (ratings.list && count <= limit);
    return {
      review: ratings.ratesCategories ? review : canRate ? reviewEach(group, review) : { ...review, readOnly: true },
      selection: takesMany
        ? {
            state,
            selecting: selection.isSelecting(group),
            onToggle: () => void selection.toggleGroup(group),
          }
        : undefined,
    };
  }

  function album(
    path: readonly string[],
    { count: listed, ...album }: AssetBrowserAlbum,
    onOpen?: () => void,
  ): AssetBrowserAlbum {
    const { id, title, tracks } = album;
    const count = Math.max(listed, tracks.length);
    const whole = wholeOf(count, [...path, id], title, tracks[0]);
    const group: AssetGroup = { path, packId: id, count, items: tracks, whole };
    const pressed = selection.groupState(group);
    const onToggle = (select?: boolean) => selection.toggleGroup(group, select);
    const review = { ...ratings.describe(tracks, title), previews: undefined };
    return {
      ...album,
      count,
      selected: pressed,
      selecting: selection.isSelecting(group),
      onOpen,
      onToggle: takesMany ? () => onToggle() : undefined,
      review:
        (whole && ratings.describe([whole], title)) ??
        (ratings.list && count <= limit
          ? {
              ...reviewEach(group, review),
              selection: takesMany ? { label: `Select all of ${title}`, pressed, onToggle } : undefined,
            }
          : { ...review, vote: undefined, note: undefined, readOnly: true }),
    };
  }
  return { wholeOf, category, album };
}
