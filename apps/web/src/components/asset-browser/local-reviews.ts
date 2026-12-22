import { useId, useState } from 'react';
import { create } from 'zustand';

import { api } from '../../lib/api/client';
import type { AssetBrowserItem, AssetBrowserVote } from '../glass/asset-browser/types';

export type LocalReview = { item: AssetBrowserItem; vote?: AssetBrowserVote | null; note?: string; pending: boolean };
type Reviews = Readonly<Record<string, LocalReview>>;

const none: Reviews = {};
// Unsent thumbs and notes outlive the drawer that shows the browser; each lives under its chat draft's key.
const drafts = create<Record<string, Reviews>>()(() => ({}));
// Sends in flight, by draft: two mounted browsers on one draft, or a double tap, must not send one batch twice.
const sendingDrafts = new Set<string>();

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

type SendOptions = {
  /** The game's allowlist route; without one the reviews go to chat only. */
  allowlistPath?: string;
  source: string;
  /** Picks that join the reviews in the same message. */
  picks?: readonly AssetBrowserItem[];
  attach(items: readonly AssetBrowserItem[]): void;
  saved(): Promise<unknown>;
};

/** A browser's local thumbs and notes, kept per draft key when one is given. */
export function useLocalReviews(draftKey: string | undefined, limit: number) {
  const [own, setOwn] = useState(none);
  const stored = drafts((state) => (draftKey ? state[draftKey] : undefined));
  const reviews = draftKey ? (stored ?? none) : own;
  const [sending, setSending] = useState(false);
  const instance = useId();
  const lock = draftKey ?? instance;
  const update = (change: (previous: Reviews) => Reviews) => {
    if (draftKey) drafts.setState((state) => ({ [draftKey]: change(state[draftKey] ?? none) }));
    else setOwn(change);
  };
  const pending = Object.values(reviews).filter((review) => review.pending);

  /** False when the edit would hold more than `limit` unsent reviews. */
  function apply(items: readonly AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string) {
    const newCount = items.filter((item) => !reviews[item.id]?.pending && (vote || note)).length;
    if (pending.length + newCount > limit) return false;
    update((previous) => {
      const next = { ...previous };
      for (const item of items) {
        const editedVote = vote === undefined ? next[item.id]?.vote : vote;
        const editedNote = note === undefined ? next[item.id]?.note : note;
        if (editedVote || editedNote) next[item.id] = { item, vote: editedVote, note: editedNote, pending: true };
        // An empty review would hide the rating the game already has.
        else delete next[item.id];
      }
      return next;
    });
    return true;
  }

  const withReview = (item: AssetBrowserItem): AssetBrowserItem => {
    const review = reviews[item.id];
    // A sent review already reached the agent; a later pick of the same asset goes without it.
    return review?.pending ? { ...item, review: review.vote, note: review.note } : item;
  };

  /** Save the unsent reviews to the game, then attach them with any picks as one message. */
  async function send({ allowlistPath, source, picks = [], attach, saved }: SendOptions) {
    if (sendingDrafts.has(lock) || !pending.length) return 'idle' as const;
    const batch = pending;
    sendingDrafts.add(lock);
    setSending(true);
    try {
      if (allowlistPath) await save(allowlistPath, source, batch, saved);
      const reviewed = new Set(batch.map(({ item }) => item.id));
      attach([
        ...batch.map(({ item, vote, note }) => ({ ...item, review: vote, note })),
        ...picks.filter(({ id }) => !reviewed.has(id)).map(withReview),
      ]);
      // Sent reviews stay for display, but only pending ones count and ride along with later picks.
      update((current) => {
        const next = { ...current };
        for (const review of batch) {
          if (current[review.item.id] === review) next[review.item.id] = { ...review, pending: false };
        }
        return next;
      });
      return 'sent' as const;
    } catch {
      return 'failed' as const;
    } finally {
      sendingDrafts.delete(lock);
      setSending(false);
    }
  }

  return { reviews, pending, sending, apply, withReview, send };
}

async function save(path: string, source: string, batch: readonly LocalReview[], saved: () => Promise<unknown>) {
  const accepted: string[] = [];
  const disliked = new Map<string, string[]>();
  for (const { item, vote, note } of batch) {
    if (item.categoryPath) continue;
    if (vote === 'want') accepted.push(item.id);
    if (vote === 'avoid') {
      const reason = note?.trim() || 'Thumbs down';
      const ids = disliked.get(reason) ?? [];
      ids.push(item.id);
      disliked.set(reason, ids);
    }
  }
  if (accepted.length) await api(path, { method: 'POST', json: { ids: accepted } });
  for (const [note, ids] of disliked) await api(`${path}/dislikes`, { method: 'POST', json: { ids, note, source } });
  if (accepted.length || disliked.size) await saved();
}
