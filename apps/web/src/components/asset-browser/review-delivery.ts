import { useQueryClient } from '@tanstack/react-query';

import { updateChatRatings } from '../../features/build-chat/asset-draft';
import { api } from '../../lib/api/client';
import { sendKnownAssets } from '../../routes/new/adjust-resolve';
import type {
  AssetBrowserItem,
  AssetBrowserReviewQueue,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import type { LocalReview, Refused, useLocalReviews } from './local-reviews';
import { saveDislikes } from './save-dislikes';

const sources: Record<AssetBrowserSurface, string> = {
  catalogue: 'Catalogue',
  newgame: 'New Game',
  picks: 'Editor picks',
  drawer: 'Chat',
  allowlist: 'Game assets',
};

const goneText = 'No longer in the catalogue, so not saved';

/** Saves reviews of single assets to the game. A review of a whole category, or a note on its own, is for its agent. */
async function saveReviews(gameId: string, source: string, batch: readonly LocalReview[]): Promise<Refused> {
  const path = `/games/${encodeURIComponent(gameId)}/assets`;
  const assets = batch.filter(({ item, vote }) => !item.categoryPath && vote !== undefined);
  const saved: string[] = [];
  const save = async (ids: string[], send: (ids: string[]) => Promise<unknown>) => {
    if (ids.length) saved.push(...(await sendKnownAssets(ids, send)));
  };
  const idsOf = (vote: AssetBrowserVote | null) =>
    assets.filter((review) => review.vote === vote).map(({ item }) => item.id);
  await save(idsOf('want'), (ids) => api(`${path}/allowlist`, { method: 'POST', json: { ids } }));
  const disliked = new Map<string, string[]>();
  for (const { item, vote, note = '' } of assets) {
    if (vote === 'avoid') disliked.set(note.trim(), [...(disliked.get(note.trim()) ?? []), item.id]);
  }
  const notes: string[] = [];
  for (const [note, ids] of disliked)
    if (!(await saveDislikes({ gameId, ids, note, source }, (known) => saved.push(...known)))) notes.push(...ids);
  await save(idsOf(null), (ids) => api(`${path}/decisions`, { method: 'PATCH', json: { ids, state: 'not-yet' } }));
  return { notes, assets: assets.map(({ item }) => item.id).filter((id) => !saved.includes(id)) };
}

type Options = {
  /** The chat takes what the creator sends. Without one, the game gets each review straight away. */
  goesTo: 'draft' | 'chat' | 'game' | 'none';
  surface: AssetBrowserSurface;
  gameId?: string;
  user?: string;
  /** Names the browser's own reviews. A thumb that no game has is kept only there. */
  draftKey: string;
  /** False until the game's own ratings are known. */
  ready: boolean;
  local: ReturnType<typeof useLocalReviews>;
  onAttach?(items: readonly AssetBrowserItem[]): void;
  onNotice(text: string): void;
};

/** Takes the browser's unsent reviews to the game, or to the game and the chat at once. */
export function useReviewDelivery(options: Options) {
  const { goesTo, surface, gameId, user, draftKey, ready, local, onAttach, onNotice } = options;
  const client = useQueryClient();
  /** The game has the thumb on an asset, but none on a whole category. */
  const forChat = ({ item, vote, note }: LocalReview) => ({
    ...item,
    review: vote,
    note,
    ratedIn: gameId && !item.categoryPath ? `saved:${gameId}` : draftKey,
  });

  async function save(batch: readonly LocalReview[]) {
    if (!gameId) return { notes: [], assets: [] };
    try {
      const refused = await saveReviews(gameId, sources[surface], batch);
      // Any of these can wait in a chat with the thumb it had before. A new note alone leaves the thumb as it is.
      const rated = batch.filter(({ item, vote }) => vote !== undefined && !refused.assets.includes(item.id));
      updateChatRatings(
        rated.map(forChat).map((asset) => (refused.notes.includes(asset.id) ? { ...asset, note: '' } : asset)),
      );
      return refused;
    } finally {
      // Part of a batch can be saved even when the rest is not.
      await Promise.all([
        client.invalidateQueries({ queryKey: ['allowlist', gameId] }),
        client.invalidateQueries({ queryKey: ['asset-browser-thumbnails', user, gameId, 'allowed'] }),
      ]);
    }
  }
  /** Saves what waits, and then what was rated meanwhile, even when the browser has closed by then. */
  async function saveNow() {
    const outcome = await local.send(async (batch) => {
      const refused = await save(batch);
      // With a chat, the agent still gets all of it.
      if (refused.notes.length) onNotice('Saved without the note, which looks like personal details');
      if (refused.assets.length) onNotice(goneText);
      return refused;
    });
    if (outcome === 'sent') await saveNow();
    if (outcome === 'failed') onNotice('Could not save reviews. Try again.');
  }

  /** Sends the unsent reviews to the chat, with any picks in the same message. */
  async function sendToChat(picks: readonly AssetBrowserItem[] = []) {
    let notice = 'Reviews saved';
    const outcome = await local.send(async (batch) => {
      const refused = await save(batch);
      // A rating that was only taken away leaves nothing to say about the asset.
      const said = batch.filter(({ vote, note }) => vote || note);
      const saidOf = new Set(said.map(({ item }) => item.id));
      const items = [...said.map(forChat), ...picks.filter(({ id }) => !saidOf.has(id)).map(local.withReview)];
      if (items.length) {
        onAttach?.(items);
        notice = 'Reviews attached to chat';
      }
      if (refused.assets.length) notice = goneText;
      return refused;
    });
    if (outcome === 'sent') onNotice(notice);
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
  return { attach, queue, saveNow };
}
