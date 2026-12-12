import { updateError } from './copy.js';
import type { InstalledGame } from './library.js';
import type { PlayerRow } from './render.js';
import type { UpdateItem, UpdateState } from './update.js';

export type Row = PlayerRow & { id: string; press?: () => void; adjust?: (delta: number) => void };
const size = (bytes: number) => `${Math.max(1, Math.ceil(bytes / 1_000_000))} MB`;

export function updateRow(state: UpdateState, staged: number, press: () => void): Row | null {
  const candidates = state.items.filter((item) => item.status !== 'installed' && item.status !== 'deferred');
  const active = state.phase === 'downloading' || state.phase === 'installing';
  if (active) {
    const total = candidates.reduce((sum, item) => sum + item.sizeBytes, 0);
    const done = candidates.reduce((sum, item) => sum + item.receivedBytes, 0);
    const progress = total ? Math.min(1, done / total) : 0;
    return { id: '$update', kind: 'update', label: 'Updating…', progress, detail: `${Math.round(progress * 100)}%` };
  }
  if (state.phase === 'restarting') return { id: '$update', kind: 'update', label: 'Restarting OGM…' };
  if (staged > 0 && state.phase !== 'ready' && state.phase !== 'available') {
    return { id: '$update', kind: 'update', label: 'Update all', count: staged, press };
  }
  if (state.phase === 'error')
    return {
      id: '$update',
      kind: 'update',
      label: 'Retry update',
      press,
      ...(state.error && { detail: updateError(state.error.code, state.error.message) }),
    };
  if (!candidates.length || (state.phase !== 'ready' && state.phase !== 'available')) return null;
  const bytes = candidates.reduce((sum, item) => sum + Math.max(0, item.sizeBytes - item.receivedBytes), 0);
  return {
    id: '$update',
    kind: 'update',
    label: 'Update all',
    count: candidates.length,
    press,
    ...(bytes > 0 && state.phase === 'available' && { detail: size(bytes) }),
  };
}

export function gameBadge(game: InstalledGame, item: UpdateItem | undefined, now: number): string | undefined {
  if (game.kind === 'rom' || item?.status === 'deferred') return 'Needs Player update';
  if (item?.status === 'staged') return 'Update ready';
  if (item?.status === 'downloading' || item?.status === 'verifying') return 'Downloading';
  const age = now - Date.parse(game.installedAt);
  return age >= 0 && age < 24 * 60 * 60 * 1000 ? 'New' : undefined;
}
