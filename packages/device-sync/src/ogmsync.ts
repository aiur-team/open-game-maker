import type { SyncHeader } from '@ogm/contracts/scores';

import { readCursor, isSequence } from './cursor.js';
import { canonicalize } from './jcs.js';
import { signRecord } from './sign.js';
import type { DeviceStore, LocalRecord } from './store.js';

export function pendingRecords(store: DeviceStore, max = 500): LocalRecord[] {
  if (!isSequence(max)) throw new RangeError('Invalid device record limit');
  return store.recordsAfter(readCursor(store.platform).syncedThrough).slice(0, max);
}

export function syncHeader(store: DeviceStore, fromSeq: number, toSeq: number): SyncHeader {
  const { deviceId, publicKey, runtime, signer } = store.identity;
  return signRecord(
    {
      v: 1 as const,
      type: 'header' as const,
      device: deviceId,
      publicKey,
      runtime,
      profiles: store.profiles(),
      fromSeq,
      toSeq,
    },
    signer,
  );
}

/** The archive contains only the signed header and locally authored score and save records. */
export function writeOgmsync(store: DeviceStore, { fromSeq = 0 }: { fromSeq?: number } = {}): string {
  const records = store.recordsAfter(fromSeq);
  const header = syncHeader(store, fromSeq, records[records.length - 1]?.seq ?? fromSeq);
  return `${[header, ...records].map(canonicalize).join('\n')}\n`;
}
