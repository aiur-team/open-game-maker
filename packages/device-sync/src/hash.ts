import { sha256 } from '@noble/hashes/sha2.js';

import { b64uEncode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';

export function sha256B64u(bytes: Uint8Array): string {
  return b64uEncode(sha256(bytes));
}

/** Hashes the canonical representation of a committed score, including its signature. */
export function chainHash(record: object): string {
  return sha256B64u(utf8Encode(canonicalize(record)));
}
