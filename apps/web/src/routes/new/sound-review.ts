import type { SoundRatings } from '../../components/asset-browser/use-asset-ratings';
import { api, ApiError } from '../../lib/api/client';
import { sendKnownAssets } from './adjust-resolve';

async function saveDislikeBatch(path: string, ids: string[], note: string, settled: Set<string>): Promise<void> {
  try {
    await sendKnownAssets(ids, async (known) => {
      await api(path, { method: 'POST', json: { ids: known, source: 'New Game', ...(note ? { note } : {}) } });
      for (const id of known) settled.add(id);
    });
    // An asset that has left the catalogue cannot get a dislike.
    for (const id of ids) settled.add(id);
  } catch (error) {
    // The repository refuses a note that reads like personal details. The planner still gets it from the draft.
    const refused =
      note && error instanceof ApiError && error.status === 403 && (error.body as { ok?: unknown } | null);
    if (!refused || refused.ok !== false) throw error;
    await saveDislikeBatch(path, ids, '', settled);
  }
}

/** Save explicit negative reviews without rewriting decisions already confirmed on a previous attempt. */
export async function saveSoundDislikes(gameId: string, ratings: SoundRatings, settled: Set<string>): Promise<void> {
  const byNote = new Map<string, string[]>();
  for (const { id, kind, note = '' } of Object.values(ratings)) {
    if (kind !== 'avoid' || settled.has(id)) continue;
    const batch = byNote.get(note);
    if (batch) batch.push(id);
    else byNote.set(note, [id]);
  }
  const path = `/games/${encodeURIComponent(gameId)}/assets/allowlist/dislikes`;
  for (const [note, ids] of byNote) {
    for (let start = 0; start < ids.length; start += 100) {
      await saveDislikeBatch(path, ids.slice(start, start + 100), note, settled);
    }
  }
}
