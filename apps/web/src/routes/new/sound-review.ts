import type { SoundRatings } from '../../components/asset-browser/AssetBrowser';
import { api, ApiError } from '../../lib/api/client';

async function saveDislikeBatch(path: string, ids: string[], note: string, settled: Set<string>): Promise<void> {
  try {
    await api(path, { method: 'POST', json: { ids, source: 'New Game', ...(note ? { note } : {}) } });
  } catch (error) {
    if (!(error instanceof ApiError) || !error.body || typeof error.body !== 'object') throw error;
    // The repository refuses a note that reads like personal details. The planner still gets it from the draft.
    if (note && error.status === 403 && 'ok' in error.body && error.body.ok === false)
      return saveDislikeBatch(path, ids, '', settled);
    if (error.status !== 400 || !('error' in error.body) || error.body.error !== 'unknown_asset') throw error;
    // The API rejects the whole batch before writing. A removed catalogue entry cannot receive a dislike.
    if (ids.length > 1) {
      const middle = Math.floor(ids.length / 2);
      await saveDislikeBatch(path, ids.slice(0, middle), note, settled);
      await saveDislikeBatch(path, ids.slice(middle), note, settled);
      return;
    }
  }
  for (const id of ids) settled.add(id);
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
