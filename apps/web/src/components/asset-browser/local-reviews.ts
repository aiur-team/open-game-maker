import { useEffect, useRef } from 'react';
import { create } from 'zustand';

import type { AssetBrowserItem, AssetBrowserVote } from '../glass/asset-browser/types';

export type LocalReview = {
  item: AssetBrowserItem;
  /** `null` takes away the rating that the game has. */
  vote?: AssetBrowserVote | null;
  note?: string;
  at: string;
  pending: boolean;
};
type Reviews = Readonly<Record<string, LocalReview>>;
type Draft = {
  reviews: Reviews;
  /** The assets whose reviews are on their way. Two browsers on one draft, or a double tap, must not send them twice. */
  sending?: ReadonlySet<string>;
  /** The last send failed, and nothing was rated since. */
  failed?: boolean;
};

/** What the game has on record for an asset. */
export type SavedRating = { vote?: AssetBrowserVote; note?: string };

const empty: Draft = { reviews: {} };
// Unsent thumbs and notes outlive the browser they were given in, which closes with its sheet or drawer.
const drafts = create<Record<string, Draft>>()(() => ({}));

export function resetLocalReviewDrafts(): void {
  drafts.setState({}, true);
}

export function countVotes(votes: readonly (AssetBrowserVote | null | undefined)[]) {
  const count = (kind: AssetBrowserVote) => votes.filter((vote) => vote === kind).length;
  return { up: count('want'), down: count('avoid') };
}

/** What every asset has in common, or nothing when they differ. */
export function shared<T>(values: readonly T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

const waiting = (reviews: Reviews) => Object.values(reviews).filter((review) => review.pending);

type Options = {
  draftKey: string;
  /** The most reviews that can wait at once. */
  limit: number;
  saved(item: AssetBrowserItem): SavedRating;
  /** Whether what is sent goes to a game, and not only to an agent. */
  hasGame?: boolean;
};

/** A browser's thumbs and notes, from the tap until they are sent. */
export function useLocalReviews({ draftKey, limit, saved, hasGame }: Options) {
  const { reviews, sending, failed } = drafts((state) => state[draftKey]) ?? empty;
  const read = () => drafts.getState()[draftKey] ?? empty;
  const write = (draft: Draft) => drafts.setState({ [draftKey]: draft });
  // An open review window keeps the functions it was opened with, and the game's ratings can change meanwhile.
  const latestSaved = useRef(saved);
  latestSaved.current = saved;

  useEffect(() => {
    const draft = drafts.getState()[draftKey];
    if (!hasGame || !draft) return;
    // The game can have changed a rating since it was sent there. The rating of a category only went to the agent.
    const kept = Object.entries(draft.reviews).filter(([, { pending, item }]) => pending || item.categoryPath);
    drafts.setState({ [draftKey]: { ...draft, reviews: Object.fromEntries(kept) } });
  }, [draftKey, hasGame]);

  /** False when the edit would hold more than `limit` unsent reviews. */
  function apply(items: readonly AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string) {
    const draft = read();
    const next = { ...draft.reviews };
    const at = new Date().toISOString();
    for (const item of items) {
      const before = next[item.id];
      const inGame = latestSaved.current(item);
      // A sent thumb is in the game too, even when the game's ratings could not be loaded again.
      const gameVote = inGame.vote ?? (hasGame && !item.categoryPath ? before?.vote : undefined);
      // Taking back an unsent thumb shows the game's own rating again. Taking that one back removes it.
      const unsentThumb = !!before?.pending && before.vote !== undefined;
      const cleared = draft.sending?.has(item.id) || (!unsentThumb && gameVote) ? null : undefined;
      // The game has a note only on its thumbs-down, so a new note goes there with that.
      const withDislike = before?.vote === undefined && note !== undefined && inGame.vote === 'avoid';
      const editedVote = vote === undefined ? (withDislike ? 'avoid' : before?.vote) : (vote ?? cleared);
      // A thumb leaves the note as it is. The game's own goes along, because a rating without it would erase it.
      const editedNote = note ?? before?.note ?? (editedVote ? inGame.note : undefined);
      if (editedVote !== undefined || (editedNote && editedNote !== inGame.note))
        next[item.id] = { item, vote: editedVote, note: editedNote, at, pending: true };
      // A review that says nothing new would hide the rating the game already has.
      else delete next[item.id];
    }
    if (waiting(next).length > limit) return false;
    write({ reviews: next, sending: draft.sending });
    return true;
  }

  const withReview = (item: AssetBrowserItem): AssetBrowserItem => {
    const review = reviews[item.id];
    // A sent review already reached the agent; a later pick of the same asset goes without it.
    return review?.pending ? { ...item, review: review.vote, note: review.note } : item;
  };

  /** Hands the unsent reviews to `deliver`, which returns the assets whose note was refused. When it fails, they stay. */
  async function send(deliver: (batch: readonly LocalReview[]) => Promise<readonly string[]>) {
    const draft = read();
    const batch = waiting(draft.reviews);
    if (draft.sending || !batch.length) return 'idle' as const;
    write({ reviews: draft.reviews, sending: new Set(batch.map(({ item }) => item.id)) });
    let refusedNotes: readonly string[];
    try {
      refusedNotes = await deliver(batch);
    } catch {
      write({ reviews: read().reviews, failed: true });
      return 'failed' as const;
    }
    // Sent reviews stay for display, but only pending ones count and ride along with later picks.
    const reviews = { ...read().reviews };
    for (const review of batch) {
      const { id } = review.item;
      if (reviews[id] !== review) continue;
      reviews[id] = { ...review, note: refusedNotes.includes(id) ? '' : review.note, pending: false };
    }
    write({ reviews });
    return 'sent' as const;
  }

  return { reviews, pending: waiting(reviews), sending: !!sending, failed: !!failed, apply, withReview, send };
}
