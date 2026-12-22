import { useEffect, useState } from 'react';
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

const none: Reviews = {};
// Unsent thumbs and notes outlive the drawer that shows the browser; each lives under its chat draft's key.
const drafts = create<Record<string, Reviews>>()(() => ({}));
// What is being sent, by draft: two mounted browsers on one draft, or a double tap, must not send one batch twice.
const sendingDrafts = new Map<string, ReadonlySet<string>>();
let unnamed = 0;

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
  /** Keeps the reviews when the browser closes. */
  draftKey?: string;
  /** The most reviews that can wait at once. */
  limit: number;
  /** Whether the game has a rating for this asset. */
  isRated(item: AssetBrowserItem): boolean;
};

/** A browser's thumbs and notes, from the tap until they are sent. */
export function useLocalReviews({ draftKey, limit, isRated }: Options) {
  const [ownKey] = useState(() => `unnamed ${++unnamed}`);
  const key = draftKey ?? ownKey;
  const reviews = drafts((state) => state[key]) ?? none;
  const [status, setStatus] = useState<'ready' | 'sending' | 'failed'>('ready');
  useEffect(
    () => () =>
      drafts.setState((state) => {
        const rest = { ...state };
        delete rest[ownKey];
        return rest;
      }, true),
    [ownKey],
  );
  const update = (change: (previous: Reviews) => Reviews) =>
    drafts.setState((state) => ({ [key]: change(state[key] ?? none) }));

  /** False when the edit would hold more than `limit` unsent reviews. */
  function apply(items: readonly AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string) {
    const current = drafts.getState()[key] ?? none;
    const added = items.filter((item) => !current[item.id]?.pending && (vote || note)).length;
    if (waiting(current).length + added > limit) return false;
    const onTheWay = sendingDrafts.get(key);
    const at = new Date().toISOString();
    update((previous) => {
      const next = { ...previous };
      for (const item of items) {
        const before = next[item.id];
        // Taking back an unsent thumb shows the game's own rating again. Taking that one back removes it.
        const inGame = onTheWay?.has(item.id) || (!before?.pending && isRated(item));
        const cleared = inGame ? null : undefined;
        const editedVote = vote === undefined ? before?.vote : (vote ?? cleared);
        const editedNote = note === undefined ? before?.note : note;
        if (editedVote !== undefined || editedNote)
          next[item.id] = { item, vote: editedVote, note: editedNote, at, pending: true };
        // An empty review would hide the rating the game already has.
        else delete next[item.id];
      }
      return next;
    });
    setStatus((current) => (current === 'failed' ? 'ready' : current));
    return true;
  }

  const withReview = (item: AssetBrowserItem): AssetBrowserItem => {
    const review = reviews[item.id];
    // A sent review already reached the agent; a later pick of the same asset goes without it.
    return review?.pending ? { ...item, review: review.vote, note: review.note } : item;
  };

  /** Hands the unsent reviews to `deliver`. They stay unsent when that fails. */
  async function send(deliver: (batch: readonly LocalReview[]) => Promise<void>) {
    const batch = waiting(drafts.getState()[key] ?? none);
    if (sendingDrafts.has(key) || !batch.length) return 'idle' as const;
    sendingDrafts.set(key, new Set(batch.map(({ item }) => item.id)));
    setStatus('sending');
    try {
      await deliver(batch);
      // Sent reviews stay for display, but only pending ones count and ride along with later picks.
      if (drafts.getState()[key])
        update((current) => {
          const next = { ...current };
          for (const review of batch) {
            if (current[review.item.id] === review) next[review.item.id] = { ...review, pending: false };
          }
          return next;
        });
      sendingDrafts.delete(key);
      setStatus('ready');
      return 'sent' as const;
    } catch {
      sendingDrafts.delete(key);
      setStatus('failed');
      return 'failed' as const;
    }
  }

  return {
    reviews,
    pending: waiting(reviews),
    sending: status === 'sending',
    /** The last send failed, and nothing was rated since. */
    failed: status === 'failed',
    apply,
    withReview,
    send,
  };
}
