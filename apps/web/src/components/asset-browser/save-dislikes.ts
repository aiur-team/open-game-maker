import { api, ApiError } from '../../lib/api/client';
import { sendKnownAssets } from '../../routes/new/adjust-resolve';

type Dislikes = { gameId: string; ids: string[]; note?: string; source: string };
type Refusal = { verdict?: { reasons?: readonly { code: string }[] } } | null;

/** The repository refuses text that reads like personal details or like a password. */
const refusesText = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 403 &&
  !!(error.body as Refusal)?.verdict?.reasons?.some(({ code }) => code === 'pii' || code === 'secret');

/** Saves thumbs-down to the game, and says whether it kept their note. */
export async function saveDislikes(dislikes: Dislikes, onSaved?: (ids: string[]) => void): Promise<boolean> {
  const { gameId, ids, note, source } = dislikes;
  const path = `/games/${encodeURIComponent(gameId)}/assets/allowlist/dislikes`;
  try {
    await sendKnownAssets(ids, async (known) => {
      await api(path, { method: 'POST', json: { ids: known, ...(note ? { note } : {}), source } });
      onSaved?.(known);
    });
    return true;
  } catch (error) {
    if (!note || !refusesText(error)) throw error;
    await saveDislikes({ ...dislikes, note: undefined }, onSaved);
    return false;
  }
}
