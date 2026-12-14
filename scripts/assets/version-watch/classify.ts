import { createHash } from 'node:crypto';
import { compareVersion } from './compare.ts';
import type { Observation } from './stores/common.ts';

export type Seen = { version: string | null; updated: string | null; hash: string };
export type Result = { status: 'current' | 'newer available' | 'unknown'; observation: Seen };

/** Never infer recency from changing page content: advertisements and layout also change the hash. */
export function classify(owned: string | null, last: Seen | null, found: Observation): Result {
  const observation: Seen = {
    version: found.version,
    updated: found.updated,
    hash: createHash('sha256').update(found.text).digest('hex'),
  };
  const ownedComparison = compareVersion(owned, found.version) ?? compareVersion(owned, found.updated);
  const versionChange = compareVersion(last?.version ?? null, found.version);
  const dateChange = compareVersion(last?.updated ?? null, found.updated);
  if (ownedComparison !== null && ownedComparison < 0) return { status: 'current', observation };
  if (ownedComparison === 0) {
    return {
      status: versionChange === 0 && dateChange !== null && dateChange > 0 ? 'newer available' : 'current',
      observation,
    };
  }
  if (
    (ownedComparison !== null && ownedComparison > 0) ||
    (versionChange !== null && versionChange > 0) ||
    (dateChange !== null && dateChange > 0 && (versionChange === null || versionChange >= 0))
  ) {
    return { status: 'newer available', observation };
  }
  return { status: ownedComparison === null ? 'unknown' : 'current', observation };
}
