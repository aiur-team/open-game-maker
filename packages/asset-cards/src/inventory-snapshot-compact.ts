import { createHash } from 'node:crypto';

import type { AtlasInventoryRecord, InventoryContent, InventoryRecord } from './inventory-snapshot-records.js';
import { inventoryHasPrivateData } from './inventory-snapshot-privacy.js';
import type { Source } from './verified-sources.js';

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function inventoryDigest(value: InventoryContent): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function recordKey(record: InventoryRecord): string {
  return `${record.path}\0${record.kind}\0${record.sha256}\0${record.cardId ?? ''}\0${record.atlas ? '1' : '0'}`;
}

/** Hash the entire sorted record stream while storing the exact non-Atlas digest set only once. */
export function compactLibraryInventory(
  records: readonly InventoryRecord[],
  sourceIds: readonly string[],
  sources: readonly Source[],
  packs: readonly string[] = [],
): InventoryContent {
  if (inventoryHasPrivateData(sources)) throw new Error('private source metadata cannot be included in inventory');
  const sorted = [...records].sort((a, b) => {
    const left = recordKey(a);
    const right = recordKey(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const stream = createHash('sha256');
  const hashes = new Set<string>();
  const atlasRecords: AtlasInventoryRecord[] = [];
  for (const record of sorted) {
    stream.update(`${recordKey(record)}\n`);
    if (record.kind === 'metadata') continue;
    if (record.atlas) {
      atlasRecords.push({
        path: record.path,
        sha256: record.sha256,
        kind: record.kind,
        ...(record.cardId === undefined ? {} : { cardId: record.cardId }),
      });
    } else hashes.add(record.sha256);
  }
  const values = [...hashes].sort();
  const packed = Buffer.alloc(values.length * 32);
  for (let at = 0; at < values.length; at++) {
    if (!/^[0-9a-f]{64}$/u.test(values[at]!)) throw new Error('invalid inventory record hash');
    Buffer.from(values[at]!, 'hex').copy(packed, at * 32);
  }
  return {
    version: 4,
    packs: [...new Set(packs)].sort(),
    sourceIds: [...new Set(sourceIds)].sort(),
    recordsSha256: stream.digest('hex'),
    hashes: packed.toString('base64'),
    atlasRecords,
    sources: [...sources].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}

export function serializeLibraryInventory(
  records: readonly InventoryRecord[],
  sourceIds: readonly string[],
  sources: readonly Source[],
  packs: readonly string[] = [],
): string {
  const content = compactLibraryInventory(records, sourceIds, sources, packs);
  return JSON.stringify({ ...content, sha256: inventoryDigest(content) });
}
