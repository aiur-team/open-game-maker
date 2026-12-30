import type { ImportedSaveCompatibility, Profile, SaveData, SaveRevision } from '@ogm/contracts/browser';

import type { Outbox, SaveSlotId } from './outbox.js';
import type { SaveState } from './machine.js';
import type { LocalSaveStore } from './local-store.js';

export type SaveInput<S> = SaveData<S> & {
  reason: SaveRevision['reason'];
  label?: string;
};

export type PutResult =
  | { state: 'saved_local'; revision?: number }
  | { state: 'saved_cloud'; revision: number }
  | { state: 'conflict'; headRevision: number }
  | { state: 'read_only'; heldBy: string | null }
  | { state: 'quota' | 'invalid' }
  | { state: 'queued' };

type SaveIdentity = { gameId: string; deviceId: string; buildId: string; now?: () => number };

export type CloudSaveOptions = SaveIdentity & {
  mode?: 'cloud';
  baseUrl: string;
  userId: string;
  tabId: string;
  branchId: string;
  releaseId?: string;
  outbox: Outbox;
  fetch?: typeof globalThis.fetch;
  onlineTarget?: EventTarget;
  encode?: (value: unknown) => Promise<Uint8Array>;
  onState?: (slotId: SaveSlotId, state: SaveState) => void;
  /** The server no longer knows the player. Saves wait on this device, and the server is left alone until `lease`. */
  onSignedOut?: () => void;
  requestTimeoutMs?: number;
  leaseRetryMs?: number;
};

export type LocalSaveOptions = SaveIdentity & {
  mode: 'local';
  /** The client owns this store connection and closes it on disposal. */
  store: LocalSaveStore;
  releaseId: string;
  profileId: string;
  profile?: Profile;
  /** Maximum UTF-8 record size, as a nonnegative safe integer. */
  maxBytes?: number;
};

export type SaveClientOptions = CloudSaveOptions | LocalSaveOptions;

export type LoadContext<S> = {
  schema: number;
  migratesFrom?: number;
  migrate?: (save: SaveData<unknown>) => SaveData<S>;
};

export type PutOptions = {
  hidden?: boolean;
  /** The expected cloud revision, or the server ancestor when creating a local slot. */
  ifMatch?: number;
  /** Preserve this exact source even if the write head advances while queued. */
  migratedFromRevision?: number;
  releaseId?: string;
  expectedCompatibility?: ImportedSaveCompatibility;
  /** Return after IndexedDB commits; upload and retries continue in the background. */
  durableOnly?: boolean;
  /** Follow revisions acknowledged from this client when the player's slot list is stale. */
  advanceOwnHead?: boolean;
};

export type ListedSlot = {
  slotId: SaveSlotId;
  headRevision: number;
  status: 'ok' | 'needs_migration' | 'unsupported_old' | 'incompatible_after_rollback';
  olderCompatible: number[];
};

export type LoadResult<S> =
  | { status: 'empty' }
  | { status: 'ok'; save: SaveData<S>; revision: number }
  | { status: 'needs_migration'; save: SaveData<S>; revision: number }
  | { status: 'unsupported_old' | 'incompatible_after_rollback'; olderCompatible: number[] };
