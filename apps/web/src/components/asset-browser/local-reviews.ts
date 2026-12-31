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
/** What the game did not take: only the note of some assets, and all about others, which have left the catalogue. */
export type Refused = { notes: readonly string[]; assets: readonly string[] };
/** How far a delivery came, for when the rest of it fails. */
export type Delivered = { saved: string[]; notes: string[]; assets: string[] };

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

/** What is left when a creator takes back the thumb on an asset. `null` removes it from the game. */
function takenBack(before: LocalReview | undefined, inGame: SavedRating, sending: boolean): null | undefined {
  if (sending) return null;
  // Without a thumb there is nothing to take back, and a removal that waits goes on waiting.
  if (!before?.vote) return before?.vote === null || inGame.vote ? null : undefined;
  // The game's own thumb shows again behind one that it does not have yet.
  return before.pending && before.vote !== inGame.vote ? undefined : null;
}

const waiting = (reviews: Reviews) => Object.values(reviews).filter((review) => review.pending);

/** Sent reviews stay for display, but only pending ones count and ride along with later picks. */
function settle(current: Reviews, sent: readonly LocalReview[], refused: Refused): Reviews {
  const reviews = { ...current };
  for (const review of sent) {
    const { id } = review.item;
    if (reviews[id] !== review) continue;
    if (refused.assets.includes(id)) delete reviews[id];
    else reviews[id] = { ...review, note: refused.notes.includes(id) ? '' : review.note, pending: false };
  }
  return reviews;
}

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
      let editedVote = vote ?? before?.vote;
      // The rating of a category, or any rating without a game, only went to the agent.
      if (vote === null)
        editedVote =
          hasGame && !item.categoryPath ? takenBack(before, inGame, !!draft.sending?.has(item.id)) : undefined;
      // A thumb leaves the note as it is. The game's own goes along, because a rating without it would erase it.
      let editedNote = note ?? before?.note ?? (editedVote === null ? '' : editedVote && inGame.note);
      // An empty note tells the chats that it was removed. Without one to remove, nothing was said about it.
      if (!editedNote && before?.note === undefined && !inGame.note) editedNote = undefined;
      // Removing a thumb together with its note says nothing about the note that the game has.
      const newNote =
        editedNote !== undefined && editedNote !== (inGame.note ?? '') && !(vote === null && editedNote === '');
      // The game has a note only on its thumbs-down, so a new note goes there with that.
      if (newNote && editedVote === undefined && inGame.vote === 'avoid') editedVote = 'avoid';
      if (newNote || editedVote !== undefined)
        next[item.id] = { item, vote: editedVote, note: editedNote, at, pending: true };
      // A review that says nothing new would hide the rating the game already has.
      else delete next[item.id];
    }
    if (waiting(next).length > limit) return false;
    write({ reviews: next, sending: draft.sending });
    return true;
  }

  /** Drops the unsent review of an asset. False when there is none, or when it is already on its way. */
  function forget({ id }: AssetBrowserItem) {
    const draft = read();
    if (!draft.reviews[id]?.pending || draft.sending?.has(id)) return false;
    const reviews = { ...draft.reviews };
    delete reviews[id];
    write({ ...draft, reviews });
    return true;
  }

  const withReview = (item: AssetBrowserItem): AssetBrowserItem => {
    const review = reviews[item.id];
    // A sent review already reached the agent; a later pick of the same asset goes without it.
    return review?.pending ? { ...item, review: review.vote, note: review.note, ratedIn: draftKey } : item;
  };

  /** Hands the unsent reviews to `deliver`. When that fails, all but what it says was delivered stay unsent. */
  async function send(deliver: (batch: readonly LocalReview[], delivered: Delivered) => Promise<Refused>) {
    const draft = read();
    const batch = waiting(draft.reviews);
    if (draft.sending || !batch.length) return 'idle' as const;
    write({ reviews: draft.reviews, sending: new Set(batch.map(({ item }) => item.id)) });
    const delivered: Delivered = { saved: [], notes: [], assets: [] };
    try {
      const refused = await deliver(batch, delivered);
      write({ reviews: settle(read().reviews, batch, refused) });
      return 'sent' as const;
    } catch {
      const done = new Set([...delivered.saved, ...delivered.assets]);
      const sent = batch.filter(({ item }) => done.has(item.id));
      write({ reviews: settle(read().reviews, sent, delivered), failed: true });
      return 'failed' as const;
    }
  }
  const isPending = (id: string) => !!read().reviews[id]?.pending;

  return {
    reviews,
    pending: waiting(reviews),
    sending: !!sending,
    failed: !!failed,
    apply,
    forget,
    isPending,
    withReview,
    send,
  };
}
