import { readCursor } from './cursor.js';
import type { DeviceStore } from './store.js';

export type BoardOptions = { order: 'asc' | 'desc'; limit?: number; profileId?: string };
export type BoardRow = { player: string; value: number; profileId?: string; at?: string; source: 'device' | 'web' };

export function top(store: DeviceStore, gameId: string, board: string, options: BoardOptions): BoardRow[] {
  const { order, profileId } = options;
  const bestsByPlayer = new Map<string, BoardRow>();
  const direction = order === 'asc' ? 1 : -1;
  const compare = (left: BoardRow, right: BoardRow) => direction * (left.value - right.value);
  const save = (row: BoardRow) => {
    if (profileId && row.profileId !== profileId) return;
    const key = row.profileId ?? `player:${row.player}`;
    const best = bestsByPlayer.get(key);
    if (!best || compare(row, best) < 0) bestsByPlayer.set(key, row);
  };

  for (const score of store.scores(gameId)) {
    if (score.board === board)
      save({ player: score.player, value: score.value, profileId: score.profile, at: score.at, source: 'device' });
  }
  for (const remote of readCursor(store.platform).bests) {
    if (
      remote?.gameId === gameId &&
      remote.board === board &&
      typeof remote.player === 'string' &&
      Number.isSafeInteger(remote.value)
    ) {
      save({ player: remote.player, value: remote.value, profileId: remote.profileId, source: 'web' });
    }
  }
  const limit = options.limit ?? 10;
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid score board limit');
  return [...bestsByPlayer.values()].sort(compare).slice(0, Math.min(limit, 50));
}

export function bests(
  store: DeviceStore,
  gameId: string,
  board: string,
  order: BoardOptions['order'],
  profileId?: string,
): number | null {
  return top(store, gameId, board, { order, profileId, limit: 1 })[0]?.value ?? null;
}
