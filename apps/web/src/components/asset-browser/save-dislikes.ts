import { api, ApiError } from '../../lib/api/client';
import { sendKnownAssets } from '../../routes/new/adjust-resolve';

type Dislikes = { gameId: string; ids: string[]; note?: string; source: string };

/**
 * Saves thumbs-down to the game, and says whether it kept their note: the repository refuses one that reads like
 * personal details.
 */
export async function saveDislikes(dislikes: Dislikes, onSaved?: (ids: string[]) => void): Promise<boolean> {
  const { gameId, ids, note, source } = dislikes;
  const path = `/games/${encodeURIComponent(gameId)}/assets/allowlist/dislikes`;
  try {
    await sendKnownAssets(ids, async (known) => {
      await api(path, { method: 'POST', json: { ids: known, source, ...(note ? { note } : {}) } });
      onSaved?.(known);
    });
    return true;
  } catch (error) {
    const refused =
      note && error instanceof ApiError && error.status === 403 && (error.body as { ok?: unknown } | null);
    if (!refused || refused.ok !== false) throw error;
    await saveDislikes({ ...dislikes, note: undefined }, onSaved);
    return false;
  }
}
