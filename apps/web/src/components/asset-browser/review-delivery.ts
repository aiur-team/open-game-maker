import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { api } from '../../lib/api/client';
import type {
  AssetBrowserItem,
  AssetBrowserReviewQueue,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import type { LocalReview, useLocalReviews } from './local-reviews';

const sources: Record<AssetBrowserSurface, string> = {
  catalogue: 'Catalogue',
  newgame: 'New Game',
  picks: 'Editor picks',
  drawer: 'Chat',
  allowlist: 'Game assets',
};

/** Saves reviews of single assets to the game. A review of a whole category is only for its agent. */
async function saveReviews(gameId: string, source: string, batch: readonly LocalReview[]) {
  const path = `/games/${encodeURIComponent(gameId)}/assets`;
  const assets = batch.filter(({ item }) => !item.categoryPath);
  const idsOf = (vote: AssetBrowserVote | null) =>
    assets.filter((review) => review.vote === vote).map(({ item }) => item.id);
  const allowed = idsOf('want');
  if (allowed.length) await api(`${path}/allowlist`, { method: 'POST', json: { ids: allowed } });
  const disliked = new Map<string, string[]>();
  for (const { item, vote, note } of assets) {
    if (vote !== 'avoid') continue;
    const reason = note?.trim() || 'Thumbs down';
    disliked.set(reason, [...(disliked.get(reason) ?? []), item.id]);
  }
  for (const [note, ids] of disliked)
    await api(`${path}/allowlist/dislikes`, { method: 'POST', json: { ids, note, source } });
  const cleared = idsOf(null);
  if (cleared.length) await api(`${path}/decisions`, { method: 'PATCH', json: { ids: cleared, state: 'not-yet' } });
}

type Options = {
  /** The chat takes what the creator sends. Without one, the game gets each review straight away. */
  goesTo: 'draft' | 'chat' | 'game' | 'none';
  surface: AssetBrowserSurface;
  gameId?: string;
  user?: string;
  /** False until the game's own ratings are known. */
  ready: boolean;
  local: ReturnType<typeof useLocalReviews>;
  onAttach?(items: readonly AssetBrowserItem[]): void;
  onNotice(text: string): void;
};

/** Takes the browser's unsent reviews to the game, or to the game and the chat at once. */
export function useReviewDelivery({ goesTo, surface, gameId, user, ready, local, onAttach, onNotice }: Options) {
  const client = useQueryClient();

  async function save(batch: readonly LocalReview[]) {
    if (!gameId) return;
    try {
      await saveReviews(gameId, sources[surface], batch);
    } finally {
      // Part of a batch can be saved even when the rest is not.
      await Promise.all([
        client.invalidateQueries({ queryKey: ['allowlist', gameId] }),
        client.invalidateQueries({ queryKey: ['editor-picker-allowlist', gameId] }),
        client.invalidateQueries({ queryKey: ['asset-browser-thumbnails', user, gameId, 'allowed'] }),
      ]);
    }
  }
  const saveNow = async () => {
    if ((await local.send(save)) === 'failed') onNotice('Could not save reviews. Try again.');
  };
  const unsaved = goesTo === 'game' && ready && !local.failed && !local.sending && local.pending.length > 0;
  useEffect(() => {
    if (unsaved) void saveNow();
  });

  /** Sends the unsent reviews to the chat, with any picks in the same message. */
  async function sendToChat(picks: readonly AssetBrowserItem[] = []) {
    let attached = 0;
    const outcome = await local.send(async (batch) => {
      await save(batch);
      const reviewed = new Set(batch.map(({ item }) => item.id));
      const items = [
        // A rating that was only taken away leaves nothing to say about the asset.
        ...batch
          .filter(({ vote, note }) => vote || note)
          .map(({ item, vote, note }) => ({ ...item, review: vote, note })),
        ...picks.filter(({ id }) => !reviewed.has(id)).map(local.withReview),
      ];
      attached = items.length;
      if (attached) onAttach?.(items);
    });
    if (outcome === 'sent') onNotice(attached ? 'Reviews attached to chat' : 'Reviews saved');
    if (outcome === 'failed') onNotice('Could not save reviews. Try again.');
    return outcome === 'sent';
  }
  /** They carry the unsent reviews along, which stay unsent only when the game cannot save them. */
  const attach =
    onAttach &&
    ((picks: readonly AssetBrowserItem[]): boolean | Promise<boolean> => {
      if (goesTo === 'chat' && local.pending.length && ready) return sendToChat(picks);
      onAttach(picks.map(local.withReview));
      return true;
    });

  const waits = goesTo === 'chat' || (goesTo === 'game' && local.failed);
  const queue: AssetBrowserReviewQueue | undefined =
    waits && local.pending.length
      ? {
          count: local.pending.length,
          destination: goesTo === 'chat' ? 'the agent' : 'the game',
          disabled: local.sending || !ready,
          onSend: () => void (goesTo === 'chat' ? sendToChat() : saveNow()),
        }
      : undefined;
  return { attach, queue };
}
