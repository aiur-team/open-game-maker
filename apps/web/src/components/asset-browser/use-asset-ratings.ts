import { updateChatRatings } from '../../features/build-chat/asset-draft';
import { itemArtKey, itemImage } from '../glass/asset-browser/AssetBrowserCards';
import type {
  AssetBrowserItem,
  AssetBrowserRating,
  AssetBrowserRatings,
  AssetBrowserReview,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import { isAllowed, type AllowlistResult, type BrowserAllowed } from './data';
import { countVotes, shared, useLocalReviews, type SavedRating } from './local-reviews';
import { useReviewDelivery } from './review-delivery';

export type DraftRating = Pick<AssetBrowserItem, 'id' | 'name' | 'image' | 'packId' | 'categoryPath'> & {
  item: AssetBrowserItem;
  kind?: AssetBrowserVote;
  note?: string;
  at: string;
  pending: boolean;
};
export type DraftRatings = Readonly<Record<string, DraftRating>>;
/** Ratings that the screen keeps itself, as New Game does until it plans the game. */
export type RatingsDraft = {
  ratings?: DraftRatings;
  onRate(items: readonly AssetBrowserItem[], vote?: AssetBrowserVote | null, note?: string): void | boolean;
  locked?: boolean;
};

const previews = (items: readonly AssetBrowserItem[]) =>
  items.some((item) => item.image)
    ? items.map((item) => ({ id: item.id, image: itemImage(item), icon: item.kind, artKey: itemArtKey(item) }))
    : undefined;

type Asset = Pick<AssetBrowserItem, 'id' | 'packId'>;
type Options = {
  surface: AssetBrowserSurface;
  gameId?: string;
  user?: string;
  readOnly?: boolean;
  draft?: RatingsDraft;
  draftKey: string;
  limit: number;
  onAttach?(items: readonly AssetBrowserItem[]): void;
  /** What the game has decided, once it is known. */
  approved?: BrowserAllowed;
  dislikes: ReadonlyMap<string, NonNullable<AllowlistResult['dislikes']>[number]>;
  onNotice(text: string): void;
  /** The game has these, or can never have them. */
  onSaved?(ids: readonly string[]): void;
};

/** The app once saved this as the note of every thumbs-down that had none. */
const noNote = 'Thumbs down';

/** Assets that were rated together keep the order they were selected in. */
const newestFirst = <T extends { at: string }>(ratings: readonly T[]) =>
  [...ratings].sort((a, b) => b.at.localeCompare(a.at));

/**
 * Thumbs and notes on assets. Every screen gives them in the same way; only where they go is different:
 * - `draft`: New Game keeps them until it plans the game.
 * - `chat`: they wait for the creator, who sends them to the game and to its agent at once.
 * - `game`: there is no chat to send them with, so the game gets each one straight away.
 * - `none`: this user can look at ratings, not change them.
 */
export function useAssetRatings(options: Options) {
  const { gameId, readOnly, draft, draftKey, limit, onAttach, approved, dislikes, onNotice } = options;
  const goesTo = draft ? 'draft' : readOnly ? 'none' : onAttach ? 'chat' : gameId ? 'game' : 'none';
  const ready = !gameId || !!approved;
  const saved = (item: Asset): SavedRating => {
    if (isAllowed(approved, item)) return { vote: 'want' };
    const dislike = dislikes.get(item.id);
    return dislike ? { vote: 'avoid', note: dislike.note === noNote ? undefined : dislike.note } : {};
  };
  const local = useLocalReviews({ draftKey, limit, saved, hasGame: !!gameId });
  const { attach, queue, saveNow } = useReviewDelivery({ ...options, goesTo, ready, local });
  const locked = {
    draft: !!draft?.locked,
    chat: local.sending || !ready,
    game: !ready,
    none: true,
  }[goesTo];

  // Not from the item: a selected one keeps the state it had when it was picked.
  const ratingOf = (item: Asset): SavedRating => {
    if (draft) return { vote: draft.ratings?.[item.id]?.kind, note: draft.ratings?.[item.id]?.note };
    const review = local.reviews[item.id];
    if (!review) return saved(item);
    return { vote: review.vote === undefined ? saved(item).vote : (review.vote ?? undefined), note: review.note };
  };

  /** A thumb that no game has is gone as soon as it is taken back, and so is its asset in the chat. */
  const leaveChat = (items: readonly AssetBrowserItem[]) =>
    updateChatRatings(items.map(({ id }) => ({ id, ratedIn: draftKey })));

  /** False when nothing could be rated. */
  function apply(items: readonly AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string) {
    if (draft) return draft.onRate(items, vote, note) !== false;
    // The game keeps a note only with a thumbs-down.
    const kept = goesTo === 'game' && vote !== undefined && vote !== 'avoid' ? '' : note;
    if (!local.apply(items, vote, kept)) {
      onNotice(`Send your current reviews before adding more than ${limit}`);
      return false;
    }
    if (vote === null) leaveChat(items);
    if (goesTo === 'game') void saveNow();
    return true;
  }

  const describe = (items: readonly AssetBrowserItem[], title: string): AssetBrowserReview => {
    const ratings = items.map(ratingOf);
    return {
      title,
      vote: shared(ratings.map(({ vote }) => vote)),
      note: shared(ratings.map(({ note }) => note)),
      canAllow: items.every((item) => item.canAllow !== false),
      readOnly: locked,
      noteOnDislike: goesTo === 'game',
      previews: previews(items),
      onApply: (vote, note) => apply(items, vote, note),
    };
  };

  // What can still change: a new game's ratings, those that were not sent, or those given in this window.
  const rated: AssetBrowserRating[] = draft
    ? newestFirst(Object.values(draft.ratings ?? {})).map(({ item, kind, note }) => ({ item, vote: kind, note }))
    : newestFirst(goesTo === 'game' ? Object.values(local.reviews) : local.pending)
        .filter(({ vote, note }) => vote || note)
        .map(({ item, vote, note }) => ({ item, vote: vote ?? undefined, note }));
  const list: AssetBrowserRatings = {
    entries: rated,
    readOnly: locked,
    noteOnDislike: goesTo === 'game',
    onChange: (item, vote, note) => void apply([item], vote, note),
    onRemove: (item) => {
      // One that was not sent is only forgotten, so the rating that the game has shows again.
      if (draft || !local.forget(item)) apply([item], null, '');
      else leaveChat([item]);
    },
  };

  return {
    locked,
    /** A whole category can only be rated where someone reads the review. The game has no such rating. */
    ratesCategories: goesTo === 'draft' || goesTo === 'chat',
    ratingOf,
    apply,
    describe,
    attach,
    /** What was picked can go to the chat again once the reviews that are on their way have arrived. */
    sending: local.sending,
    list: goesTo === 'none' ? undefined : list,
    totals: { ...countVotes(rated.map(({ vote }) => vote)), notes: rated.filter(({ note }) => note).length },
    queue,
    /** Whether the game still has to save this one. */
    waits: ({ id }: AssetBrowserItem) => goesTo === 'game' && local.isPending(id),
    /** Whether saving one of these failed, so that applying the thumb again is what comes next. */
    unsaved: (items: readonly AssetBrowserItem[]) =>
      goesTo === 'game' && local.failed && items.some(({ id }) => local.reviews[id]?.pending),
  };
}
