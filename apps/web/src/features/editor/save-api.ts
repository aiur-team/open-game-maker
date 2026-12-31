import type { PlaySnapshot, PlaySnapshotWithSave, SaveData, SaveRevision, SaveSlot } from '@ogm/contracts/browser';
import {
  PlaySnapshotSaveSchema,
  SaveRevisionSchema,
  isImportedSave,
  isSaveBytes,
  savesPath,
  snapshotsPath,
  unpackImportedSave,
} from '@ogm/contracts/browser';

import { api, ApiError, apiFetch } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import type { DesignSnapshot } from './api';
import { createStableId } from './transactions';

export type SaveContext = {
  /** The branch (`main` or a branch id) and build the player is running. */
  branch: string;
  buildId: string;
  releaseId?: string;
  /** The account that started play, which can differ from the current browser session. */
  expectedUserId?: string;
  migratedFromRevision?: number;
};

export function saveAccountHeaders(expectedUserId: string | undefined): Record<string, string> {
  return expectedUserId === undefined ? {} : { 'x-ogm-expected-user-id': expectedUserId };
}

/** The save arrived but cannot be used: its bytes do not decode, or the game's restore threw on them. */
export class UnreadableSave extends Error {
  constructor(
    readonly reason: 'decode-failed' | 'restore-threw',
    /** The cloud revision that would not decode, when known. */
    readonly revision?: number,
  ) {
    super(`unreadable save: ${reason}`);
    this.name = 'UnreadableSave';
  }
}

function saveRequest<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return withDeadline(new AbortController().signal, request);
}

/** The browser has already gunzipped the body: the API serves the bytes with `content-encoding: gzip`. */
export async function getSave(
  gameId: string,
  slotId: SaveSlot['slotId'],
  revision?: number,
  expectedUserId?: string,
): Promise<SaveData<unknown>> {
  return (await getSaveWithRevision(gameId, slotId, expectedUserId, undefined, undefined, revision)).save;
}

/** The revision describes the bytes returned by this request, independent of any earlier list. */
export async function getSaveWithRevision(
  gameId: string,
  slotId: SaveSlot['slotId'],
  userId?: string,
  branch?: string,
  signal?: AbortSignal,
  requestedRevision?: number,
  timeoutMs?: number,
): Promise<{ save: SaveData<unknown>; revision?: number }> {
  const path = savesPath(gameId, slotId);
  return withDeadline(
    signal,
    async (requestSignal) => {
      const response = await apiFetch(
        requestedRevision === undefined ? path : `${path}?revision=${requestedRevision}`,
        {
          headers: {
            ...saveAccountHeaders(userId),
            ...(userId ? { 'x-save-user': userId } : {}),
            ...(branch ? { 'x-save-branch': branch } : {}),
          },
          signal: requestSignal,
          cache: 'no-store',
        },
      );
      if (!response.ok) throw new ApiError(response.status, undefined);
      const revisionHeader = response.headers.get('x-save-revision');
      const revision = revisionHeader === null ? undefined : Number(revisionHeader);
      if (revision !== undefined && (!Number.isSafeInteger(revision) || revision <= 0))
        throw new Error('invalid save revision');
      // A body that does not arrive is a network fault; one that arrives and does not decode is unreadable.
      if (response.headers.get('x-save-format') === 'ogm-imported-v1') {
        const data = new Uint8Array(await response.arrayBuffer());
        const bundle = await unpackImportedSave(data).catch(() => {
          throw new UnreadableSave('decode-failed', revision);
        });
        if (String(bundle.saveSchemaVersion) !== response.headers.get('x-save-schema'))
          throw new Error('save schema mismatch');
        return { save: { saveSchemaVersion: bundle.saveSchemaVersion, data }, revision };
      }
      const text = await response.text();
      let save: SaveData<unknown> | null;
      try {
        save = JSON.parse(text) as SaveData<unknown> | null;
      } catch {
        throw new UnreadableSave('decode-failed', revision);
      }
      if (typeof save !== 'object' || save === null) throw new UnreadableSave('decode-failed', revision);
      return { save, revision };
    },
    timeoutMs,
  );
}

/** Takes this device's play lease, then writes one gzipped revision; `headRevision` 0 creates the slot. */
export async function putSave(
  gameId: string,
  slotId: SaveSlot['slotId'],
  payload: SaveData<unknown>,
  headRevision: number | undefined,
  context: SaveContext,
): Promise<{ revision: number }> {
  const deviceId = saveDeviceId();
  let body: ArrayBuffer;
  const format: Record<string, string> = {};
  if (isSaveBytes(payload.data)) {
    if (!isImportedSave(payload.data)) throw new Error('invalid imported save');
    const bundle = await unpackImportedSave(payload.data);
    if (bundle.saveSchemaVersion !== payload.saveSchemaVersion) throw new Error('save schema mismatch');
    body = await gzipBytes(payload.data);
    format['x-save-format'] = 'ogm-imported-v1';
  } else {
    body = await gzipJson({
      saveSchemaVersion: payload.saveSchemaVersion,
      data: payload.data,
      thumbnail: payload.thumbnail,
    });
  }
  const headers = saveAccountHeaders(context.expectedUserId);
  await saveRequest((signal) =>
    api(`${savesPath(gameId)}/lease`, { method: 'POST', json: { deviceId, tabId }, signal, headers }),
  );
  return saveRequest(async (signal) =>
    api(savesPath(gameId, slotId), {
      method: 'PUT',
      signal,
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
        'if-match': String(headRevision ?? 0),
        'idempotency-key': `${deviceId}:${randomSequence()}`,
        'x-save-schema': String(payload.saveSchemaVersion),
        'x-save-branch': context.branch,
        'x-save-build': context.buildId,
        ...(context.releaseId === undefined ? {} : { 'x-save-release': context.releaseId }),
        'x-save-reason': saveReason(payload),
        ...(context.migratedFromRevision === undefined
          ? {}
          : { 'x-save-migrated-from': String(context.migratedFromRevision) }),
        ...format,
      },
      body,
    }),
  );
}

/** Keeps one named moment of play (#2330); never a save slot. */
export function createPlaySnapshot(
  gameId: string,
  snapshot: {
    buildId: string;
    name: string;
    save: SaveData<unknown>;
    sourceSnapshotId?: string;
    editorDesign?: DesignSnapshot;
    playingDesign?: DesignSnapshot;
    snapshotPermit?: string;
  },
): Promise<PlaySnapshot> {
  const { saveSchemaVersion, data, thumbnail } = snapshot.save;
  return api(snapshotsPath(gameId), {
    method: 'POST',
    json: {
      buildId: snapshot.buildId,
      name: snapshot.name,
      ...(snapshot.sourceSnapshotId ? { sourceSnapshotId: snapshot.sourceSnapshotId } : {}),
      ...(snapshot.editorDesign ? { editorDesign: snapshot.editorDesign } : {}),
      ...(snapshot.playingDesign ? { playingDesign: snapshot.playingDesign } : {}),
      ...(snapshot.snapshotPermit ? { snapshotPermit: snapshot.snapshotPermit } : {}),
      /* A picture the route would refuse is left off rather than losing the moment. */
      save: {
        saveSchemaVersion,
        data,
        ...(PlaySnapshotSaveSchema.shape.thumbnail.safeParse(thumbnail).success && thumbnail ? { thumbnail } : {}),
      },
    },
  });
}

export function getPlaySnapshot(gameId: string, snapshotId: string): Promise<PlaySnapshotWithSave> {
  return api(snapshotsPath(gameId, snapshotId), { cache: 'no-store' });
}

/** The SDK adds why it saved (`pause`, `interval`...) to each save.write; the bridge passes it through untyped. */
export function saveReason(payload: SaveData<unknown>): SaveRevision['reason'] {
  const parsed = SaveRevisionSchema.shape.reason.safeParse((payload as { reason?: unknown }).reason);
  return parsed.success ? parsed.data : 'checkpoint';
}

function gzipJson(value: unknown): Promise<ArrayBuffer> {
  const stream = new Response(JSON.stringify(value)).body!.pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function gzipBytes(value: Uint8Array): Promise<ArrayBuffer> {
  const stream = new Blob([new Uint8Array(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

const DEVICE_KEY = 'ogm:saves:device';
export const tabId = createStableId('tab_');
let memoryDeviceId: string | undefined;

/** One id per browser, shared by its tabs; without storage it lasts for this page. */
export function saveDeviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored !== null) return stored;
    const deviceId = createStableId('device_');
    localStorage.setItem(DEVICE_KEY, deviceId);
    return deviceId;
  } catch {
    memoryDeviceId ??= createStableId('device_');
    return memoryDeviceId;
  }
}

/**
 * The API replays a write whose device and sequence it has seen, so tabs sharing a device must never pick the same
 * sequence: a random 53-bit one keeps them apart without a shared counter.
 */
function randomSequence(): number {
  const [high, low] = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return (high! & 0x1fffff) * 2 ** 32 + low!;
}
