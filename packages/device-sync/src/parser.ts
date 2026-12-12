import { parseDeviceRecord, SyncHeaderSchema, type SaveRecord, type SyncHeader } from '@ogm/contracts/scores';

import { b64uDecode } from './bytes.js';
import { verifyRecord } from './sign.js';
import { usablePathSegment, type LocalRecord } from './store.js';

export type UnsupportedDeviceRecord = { line: number; v: number; id?: string; raw: unknown };
export type InvalidDeviceRecord = { line?: number; path?: string; reason: string };
export type ParsedOgmsync = {
  header: SyncHeader | null;
  records: LocalRecord[];
  unsupported: UnsupportedDeviceRecord[];
  invalid: InvalidDeviceRecord[];
};

function empty(): ParsedOgmsync {
  return { header: null, records: [], unsupported: [], invalid: [] };
}

function parseLine(text: string, line: number, result: ParsedOgmsync, expectHeader: boolean, path?: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    result.invalid.push({ line, path, reason: 'Invalid JSON' });
    return null;
  }
  const parsed = parseDeviceRecord(raw);
  if (parsed.status === 'unsupported') {
    result.unsupported.push({ line, v: parsed.v, id: parsed.id, raw });
    return null;
  }
  if (parsed.status === 'invalid' || (parsed.record.type === 'header') !== expectHeader) {
    result.invalid.push({ line, path, reason: expectHeader ? 'Invalid sync header' : 'Invalid device record' });
    return null;
  }
  return parsed.record;
}

export function parseOgmsync(text: string): ParsedOgmsync {
  const result = empty();
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    if (index === lines.length - 1 && !line.trim()) continue;
    const record = parseLine(line, index + 1, result, index === 0);
    if (!record) continue;
    if (record.type === 'header') result.header = record;
    else if (result.header && record.device !== result.header.device) {
      result.invalid.push({ line: index + 1, reason: 'Device record belongs to another device' });
    } else result.records.push(record);
  }
  return result;
}

export type DataTreeFile = { path: string; text: string | (() => string) };

function unpackJson(file: DataTreeFile | undefined, fallback: unknown, invalid: InvalidDeviceRecord[]): unknown {
  if (!file) return fallback;
  try {
    return JSON.parse(typeof file.text === 'string' ? file.text : file.text()) as unknown;
  } catch {
    invalid.push({ path: file.path, reason: 'Invalid JSON' });
    return fallback;
  }
}

/** Reads public device metadata, score logs and saves from a dropped OGM tree. */
export function readDataTree(files: Iterable<DataTreeFile>): ParsedOgmsync {
  const result = empty();
  let identity: DataTreeFile | undefined;
  let profiles: DataTreeFile | undefined;
  const saves = new Map<string, { primary?: { record: SaveRecord; path: string }; backup?: SaveRecord }>();

  for (const file of files) {
    const segments = file.path.replace(/^OGM\//, '').split('/');
    if (segments[0] !== 'data' || segments.some((segment) => !segment || segment === '.' || segment === '..')) continue;
    const [, game, area, profile, name] = segments;
    if (segments.length === 2) {
      if (game === 'device.json') identity = file;
      if (game === 'profiles.json') profiles = file;
      continue;
    }
    if (!game || !usablePathSegment(game)) continue;
    const scoreLog = segments.length === 3 && area === 'scores.jsonl';
    const saveFile =
      segments.length === 5 &&
      area === 'saves' &&
      profile &&
      usablePathSegment(profile) &&
      name?.match(/^(auto|[123])\.json(?:\.bak)?$/);
    if (!scoreLog && !saveFile) continue;

    let text: string;
    try {
      text = typeof file.text === 'string' ? file.text : file.text();
    } catch {
      result.invalid.push({ path: file.path, reason: 'Device data file could not be read' });
      continue;
    }
    const lines = scoreLog ? text.split('\n').slice(0, -1) : [text];
    for (const [index, line] of lines.entries()) {
      const record = parseLine(line, index + 1, result, false, file.path);
      if (!record || record.type === 'header') continue;
      if (scoreLog && record.type === 'score' && record.game === game) {
        result.records.push(record);
      } else if (
        saveFile &&
        record.type === 'save' &&
        record.game === game &&
        record.profile === profile &&
        record.slot === saveFile[1]
      ) {
        const key = JSON.stringify([game, profile, record.slot]);
        const candidates = saves.get(key) ?? {};
        if (name?.endsWith('.bak')) candidates.backup ??= record;
        else candidates.primary = { record, path: file.path };
        saves.set(key, candidates);
      } else {
        result.invalid.push({ line: index + 1, path: file.path, reason: 'Device record does not match its file path' });
      }
    }
  }

  const metadata = unpackJson(identity, null, result.invalid) as Record<string, unknown> | null;
  if (metadata) {
    const header = SyncHeaderSchema.safeParse({
      v: 1,
      type: 'header',
      device: metadata.deviceId,
      publicKey: metadata.publicKey,
      runtime: metadata.runtime,
      profiles: unpackJson(profiles, [], result.invalid),
      fromSeq: 0,
      toSeq: 0,
    });
    if (header.success) result.header = header.data;
    else result.invalid.push({ path: identity?.path, reason: 'Invalid public device metadata' });
  }

  const { header } = result;
  const publicKey = header && b64uDecode(header.publicKey);
  for (const { primary: primaryFile, backup } of saves.values()) {
    const primary = primaryFile?.record;
    let selected = primary ?? backup;
    // Keep the primary for server-side reporting unless the backup verifies for this card.
    if (
      header &&
      publicKey &&
      primary &&
      backup?.device === header.device &&
      (primary.device !== header.device || !verifyRecord(primary, publicKey)) &&
      verifyRecord(backup, publicKey)
    ) {
      result.invalid.push({ path: primaryFile.path, reason: 'Primary save failed verification' });
      selected = backup;
    }
    if (selected) result.records.push(selected);
  }
  result.records.sort((left, right) => left.seq - right.seq);
  if (header) header.toSeq = result.records[result.records.length - 1]?.seq ?? 0;
  return result;
}
