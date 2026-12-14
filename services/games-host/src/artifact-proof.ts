import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const MAX_AGE_MS = 30_000;
const MAX_PENDING = 100_000;

function signature(secret: string, method: string, path: string, timestamp: string, nonce: string): string {
  return createHmac('sha256', secret)
    .update(JSON.stringify(['artifact-request-v1', method, path, timestamp, nonce]))
    .digest('base64url');
}

/** Issued only after the API has authorized the current player request. */
export function createArtifactProof(secret: string, method: string, path: string): string {
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  return `${timestamp}.${nonce}.${signature(secret, method, path, timestamp, nonce)}`;
}

/** Reject expired or mismatched proofs and replays seen by this process. */
export function createArtifactProofVerifier(secret: string): (proof: string, method: string, path: string) => boolean {
  const seen = new Map<string, number>();
  return (proof, method, path) => {
    const match = /^(\d{13})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/u.exec(proof);
    if (!match || !secret) return false;
    const [, timestamp, nonce, mac] = match;
    const now = Date.now();
    const issued = Number(timestamp);
    if (issued > now || now - issued > MAX_AGE_MS) return false;
    const expected = Buffer.from(signature(secret, method, path, timestamp!, nonce!));
    const actual = Buffer.from(mac!);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
    for (const [key, expires] of seen) {
      if (expires >= now) break;
      seen.delete(key);
    }
    if (seen.has(nonce!) || seen.size >= MAX_PENDING) return false;
    seen.set(nonce!, now + MAX_AGE_MS);
    return true;
  };
}
