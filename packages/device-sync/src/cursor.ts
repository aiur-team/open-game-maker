import type { DeviceStateResponse } from '@ogm/contracts/scores';

import { canonicalize } from './jcs.js';
import { devicePath, type DevicePlatform } from './platform.js';

type RemoteGame = DeviceStateResponse['games'][number];
type RemoteBest = RemoteGame['bests'][number] & { gameId: string };
type RemoteSave = Pick<RemoteGame['saves'][number], 'profileId' | 'slotId' | 'headRevision'> & { gameId: string };

export type RemoteCursor = {
  v: 1;
  syncedThrough: number;
  lastSyncAt?: string;
  saves: RemoteSave[];
  bests: RemoteBest[];
  profiles: DeviceStateResponse['profiles'];
};

export function isSequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function path(platform: DevicePlatform): string {
  return devicePath(platform.root, 'data', 'remote.json');
}

export function readCursor(platform: DevicePlatform): RemoteCursor {
  const defaults: RemoteCursor = { v: 1, syncedThrough: 0, saves: [], bests: [], profiles: [] };
  const text = platform.fs.readText(path(platform));
  if (text === null) return defaults;
  try {
    const stored = JSON.parse(text) as Partial<RemoteCursor> | null;
    if (stored?.v !== 1 || !isSequence(stored.syncedThrough)) return defaults;
    return {
      ...defaults,
      syncedThrough: stored.syncedThrough,
      lastSyncAt: typeof stored.lastSyncAt === 'string' ? stored.lastSyncAt : undefined,
      saves: Array.isArray(stored.saves) ? stored.saves : [],
      bests: Array.isArray(stored.bests) ? stored.bests : [],
      profiles: Array.isArray(stored.profiles) ? stored.profiles : [],
    };
  } catch {
    // A missing cursor can only resend immutable records. The ingest endpoint deduplicates their IDs.
    return defaults;
  }
}

export function writeCursor(platform: DevicePlatform, cursor: RemoteCursor): void {
  platform.fs.writeAtomic(path(platform), canonicalize(cursor));
}

export function withRemoteState(cursor: RemoteCursor, state: DeviceStateResponse): RemoteCursor {
  return {
    ...cursor,
    saves: state.games.flatMap(({ gameId, saves }) =>
      saves.map(({ profileId, slotId, headRevision }) => ({ gameId, profileId, slotId, headRevision })),
    ),
    bests: state.games.flatMap(({ gameId, bests }) =>
      bests.map(({ board, player, value, profileId }) => ({ gameId, board, player, value, profileId })),
    ),
    profiles: state.profiles.map(({ profileId, name, userId }) => ({ profileId, name, userId })),
  };
}
