import { saveDislikes } from '../../components/asset-browser/save-dislikes';
import type { SoundRatings } from '../../components/asset-browser/use-asset-ratings';

/** Save explicit negative reviews without rewriting decisions already confirmed on a previous attempt. */
export async function saveSoundDislikes(gameId: string, ratings: SoundRatings, settled: Set<string>): Promise<void> {
  const byNote = new Map<string, string[]>();
  for (const { id, kind, note = '' } of Object.values(ratings)) {
    if (kind !== 'avoid' || settled.has(id)) continue;
    const batch = byNote.get(note);
    if (batch) batch.push(id);
    else byNote.set(note, [id]);
  }
  const settle = (ids: string[]) => ids.forEach((id) => settled.add(id));
  for (const [note, ids] of byNote) {
    for (let start = 0; start < ids.length; start += 100) {
      const batch = ids.slice(start, start + 100);
      // The planner still gets a note that the game refused from the draft.
      await saveDislikes({ gameId, ids: batch, note, source: 'New Game' }, settle);
      // An asset that has left the catalogue cannot get a dislike.
      settle(batch);
    }
  }
}
