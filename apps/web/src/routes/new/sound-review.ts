import type { AssetBrowserItem } from '../../components/glass';
import type { AssetBrowserVote } from '../../components/glass/asset-browser/types';
import type { SoundRatings } from '../../components/asset-browser/AssetBrowser';
import { api, ApiError } from '../../lib/api/client';

async function saveDislikeBatch(path: string, ids: string[], note: string, settled: Set<string>): Promise<void> {
  try {
    await api(path, { method: 'POST', json: { ids, source: 'New Game', ...(note ? { note } : {}) } });
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.status !== 400 ||
      !error.body ||
      typeof error.body !== 'object' ||
      !('error' in error.body) ||
      error.body.error !== 'unknown_asset'
    ) {
      throw error;
    }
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

export function soundReviewNotes(ratings: SoundRatings): string[] {
  const tracksByNote = new Map<string, string[]>();
  for (const { id, name, note } of Object.values(ratings)) {
    if (!note) continue;
    const names = tracksByNote.get(note) ?? [];
    names.push(`${name} [${id}]`);
    tracksByNote.set(note, names);
  }
  return [...tracksByNote].map(([note, tracks]) => `Sound (${tracks.join(', ')}): ${note}`);
}

/** Which pack each rated sound is in, so a rated album is looked up as a whole. */
export function soundPacksOf(ratings: SoundRatings): ReadonlyMap<string, string> {
  return new Map(Object.values(ratings).flatMap(({ id, packId }) => (packId ? [[id, packId] as const] : [])));
}

export function updatedSoundRatings(
  ratings: SoundRatings,
  items: readonly AssetBrowserItem[],
  vote?: AssetBrowserVote | null,
  note?: string,
): SoundRatings {
  const updated = { ...ratings };
  const at = new Date().toISOString();
  for (const { id, name, image, packId } of items) {
    const kind = vote === undefined ? updated[id]?.kind : (vote ?? undefined);
    const text = note === undefined ? updated[id]?.note : note;
    if (kind || text) updated[id] = { id, name, image, packId, kind, note: text, at, pending: false };
    else delete updated[id];
  }
  return updated;
}
