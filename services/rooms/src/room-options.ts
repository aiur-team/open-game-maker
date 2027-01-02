import type { TeamPolicy } from '@ogm/contracts';

import type { RoomTimings } from './lifecycle.js';

export type RuntimeOptions = {
  grantSecret: string;
  internalSecret: string;
  apiInternalUrl: string;
  gamesOrigin: string;
  timings: RoomTimings;
  fetchFn: typeof fetch;
};

export type GameRoomOptions = {
  gameId: string;
  branchId: string;
  buildId: string;
  ownerId: string;
  maxPlayers: number;
  minPlayers?: number;
  initialPhase?: 'editing' | 'playing';
  /** `1` = the v1 editor relay; `2` = seats, teams, epochs and routing (#497 §4.2). Default 1. */
  protocol?: 1 | 2;
  /** Teams: `'none'` (every seat team 0) or `'alternate'` (seat n → team n % 2). */
  teams?: TeamPolicy;
  /** `'on'` admits a join past `maxPlayers` as a spectator with no seat and no authority. */
  spectators?: 'off' | 'on';
  /** Pause the epoch for every seat while a seat's rejoin window is open. Default true. */
  pauseOnDisconnect?: boolean;
  /** Opaque client-computed ruleset pin; `''` disables the join comparison. */
  rulesetHash?: string;
  /** N1's `AuthorityMode`, relayed to clients in `net.start` as an opaque string. Default `'host'`. */
  mode?: string;
  /** Test seam for the fixed start lead; clamped to 500..5000 ms. */
  startLeadMs?: number;
  timings?: Partial<RoomTimings>;
  runtime?: RuntimeOptions;
};
