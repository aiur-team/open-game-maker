import type { DeviceStateResponse, DeviceSyncResponse, RecordOutcome } from '@ogm/contracts/scores';

import { utf8Encode } from './bytes.js';
import { isSequence, readCursor, withRemoteState, writeCursor } from './cursor.js';
import { deviceEndpoint } from './http.js';
import { canonicalize } from './jcs.js';
import { syncHeader } from './ogmsync.js';
import { devicePath, type HttpFn } from './platform.js';
import { usablePathSegment, type DeviceStore, type LocalRecord } from './store.js';

type SyncOptions = { store: DeviceStore; http: HttpFn; apiBase: string; deviceToken: string };
export type SyncResult = {
  sent: number;
  accepted: number;
  duplicates: number;
  flagged: number;
  conflicts: number;
  errors: string[];
  unpaired?: true;
};

const finalOutcomes = new Set([
  'accepted',
  'duplicate',
  'flagged',
  'rejected',
  'unsupported',
  'save_applied',
  'save_conflict',
]);
const inFlight = new WeakMap<DeviceStore, Promise<SyncResult>>();
const maxUploadBytes = 2 * 1024 * 1024;
const maxUploadRecords = 500;
const maxStateGames = 64;

function installedGames(store: DeviceStore): string[] {
  const { root, fs } = store.platform;
  const directory = devicePath(root, 'games');
  const ids = new Set(store.gameIds());
  for (const slug of fs.list(directory)) {
    if (!usablePathSegment(slug)) continue;
    const game = devicePath(directory, slug);
    const build = fs.readText(devicePath(game, 'current'))?.trim();
    if (!build || !usablePathSegment(build)) continue;
    const stamp = fs.readText(devicePath(game, build, 'game.json'));
    if (stamp === null) continue;
    try {
      const { gameId } = JSON.parse(stamp) as { gameId?: unknown };
      if (typeof gameId === 'string' && usablePathSegment(gameId)) ids.add(gameId);
    } catch {
      // An incomplete game install is ignored until its active stamp is readable.
    }
  }
  return [...ids].sort();
}

function acknowledge(body: string, after: number, batch: LocalRecord[]): DeviceSyncResponse {
  const parsed = JSON.parse(body) as Partial<DeviceSyncResponse> | null;
  const cursor = parsed?.syncedThrough;
  if (!isSequence(cursor) || cursor <= after || !Array.isArray(parsed?.results)) {
    throw new Error('Invalid device sync acknowledgement');
  }
  const lastCompleted = batch.findIndex((record) => record.seq === cursor);
  if (lastCompleted < 0 || parsed.results.length !== lastCompleted + 1) {
    throw new Error('Device sync acknowledgement skips a record');
  }
  for (const [index, outcome] of parsed.results.entries()) {
    const anonymous =
      outcome?.id === undefined && (outcome?.status === 'rejected' || outcome?.status === 'unsupported');
    if (!outcome || !finalOutcomes.has(outcome.status) || (!anonymous && outcome.id !== batch[index]!.id)) {
      throw new Error('Device sync acknowledgement does not match the posted record');
    }
  }
  return { results: parsed.results, syncedThrough: cursor };
}

function packBatch(store: DeviceStore, records: LocalRecord[], index: number, after: number) {
  const end = Math.min(records.length, index + maxUploadRecords);
  const maxHeader = syncHeader(store, after, records[end - 1]!.seq);
  let prefix = `{"header":${canonicalize(maxHeader)},"records":[`;
  let remaining = maxUploadBytes - utf8Encode(prefix).length - 2;
  const packed: LocalRecord[] = [];
  const lines: string[] = [];
  for (let position = index; position < end; position += 1) {
    const record = records[position]!;
    const line = canonicalize(record);
    const cost = utf8Encode(line).length + (lines.length ? 1 : 0);
    if (cost > remaining) break;
    remaining -= cost;
    packed.push(record);
    lines.push(line);
  }
  if (!packed.length) return null;
  if (packed.length < end - index) {
    const header = syncHeader(store, after, packed[packed.length - 1]!.seq);
    prefix = `{"header":${canonicalize(header)},"records":[`;
  }
  return { records: packed, body: `${prefix}${lines.join(',')}]}` };
}

function count(result: SyncResult, outcomes: RecordOutcome[]): void {
  for (const { status } of outcomes) {
    switch (status) {
      case 'accepted':
      case 'save_applied':
        result.accepted += 1;
        break;
      case 'duplicate':
        result.duplicates += 1;
        break;
      case 'flagged':
        result.flagged += 1;
        break;
      case 'save_conflict':
        result.conflicts += 1;
        break;
      case 'rejected':
        result.errors.push('Device record rejected');
        break;
      case 'unsupported':
        result.errors.push('Device record version unsupported');
        break;
    }
  }
}

async function run({ store, http, apiBase, deviceToken }: SyncOptions): Promise<SyncResult> {
  const result: SyncResult = { sent: 0, accepted: 0, duplicates: 0, flagged: 0, conflicts: 0, errors: [] };
  if (!deviceToken) return { ...result, unpaired: true };
  if (!/^[!-~]+$/.test(deviceToken)) throw new TypeError('Invalid device token');
  const headers = { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' };
  const upload = deviceEndpoint(apiBase, '/devices/me/sync');
  const platform = store.platform;
  let cursor = readCursor(platform);
  const records = store.recordsAfter(cursor.syncedThrough);

  for (let index = 0; index < records.length;) {
    try {
      const batch = packBatch(store, records, index, cursor.syncedThrough);
      if (!batch) {
        result.errors.push('Device sync record exceeds the upload byte limit');
        return result;
      }
      result.sent += batch.records.length;
      const response = await http({ method: 'POST', url: upload, headers, body: batch.body });
      if (response.status === 401) return { ...result, unpaired: true };
      if (response.status !== 200) {
        result.errors.push(`Device sync upload returned HTTP ${response.status}`);
        return result;
      }
      const acknowledgement = acknowledge(response.body, cursor.syncedThrough, batch.records);
      cursor = { ...cursor, syncedThrough: acknowledgement.syncedThrough, lastSyncAt: platform.now().toISOString() };
      writeCursor(platform, cursor);
      count(result, acknowledgement.results);
      index += acknowledgement.results.length;
    } catch {
      result.errors.push('Device sync could not confirm the batch');
      return result;
    }
  }

  try {
    const games = installedGames(store);
    const state: DeviceStateResponse = { games: [], profiles: [] };
    const profiles = new Map<string, DeviceStateResponse['profiles'][number]>();
    for (let index = 0; index < Math.max(1, games.length); index += maxStateGames) {
      const ids = games
        .slice(index, index + maxStateGames)
        .map(encodeURIComponent)
        .join(',');
      const response = await http({
        method: 'GET',
        url: deviceEndpoint(apiBase, `/devices/me/state?games=${ids}`),
        headers,
      });
      if (response.status === 401) return { ...result, unpaired: true };
      if (response.status !== 200) {
        result.errors.push(`Device sync state returned HTTP ${response.status}`);
        return result;
      }
      const page = JSON.parse(response.body) as DeviceStateResponse;
      for (const game of page.games) state.games.push(game);
      for (const profile of page.profiles) profiles.set(profile.profileId, profile);
    }
    state.profiles = [...profiles.values()];
    writeCursor(platform, withRemoteState({ ...cursor, lastSyncAt: platform.now().toISOString() }, state));
  } catch {
    result.errors.push('Device sync could not refresh remote state');
  }
  return result;
}

export function syncOnce(options: SyncOptions): Promise<SyncResult> {
  const active = inFlight.get(options.store);
  if (active) return active;
  const operation = run(options).finally(() => {
    inFlight.delete(options.store);
  });
  inFlight.set(options.store, operation);
  return operation;
}
