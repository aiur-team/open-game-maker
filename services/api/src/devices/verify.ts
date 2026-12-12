import { createHash, createPublicKey, verify } from 'node:crypto';

import { b64uDecode, canonicalize } from '@gm/device-sync/device';
import type { SaveRecord, SCORE_FLAGS, ScoreRecord, SyncHeader } from '@ogm/contracts/scores';

type SignedEnvelope = SaveRecord | ScoreRecord | SyncHeader;
type ScoreFlag = (typeof SCORE_FLAGS)[number];
type DeviceSignature = 'valid' | 'none' | 'invalid';
type ScoreIntegrityContext = {
  publicKey: string | null;
  predecessor: string | null;
  hasEarlier: boolean;
  boardKnown: boolean;
  burst: boolean;
  now: Date;
};

const minute = 60_000;
const day = 24 * 60 * minute;

export function verifySignature(record: SignedEnvelope, publicKey: string): boolean {
  const { sig, ...payload } = record;
  if (sig === undefined) return false;
  try {
    const signature = b64uDecode(sig);
    if (signature.length !== 64 || b64uDecode(publicKey).length !== 32) return false;
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
    return verify(null, Buffer.from(canonicalize(payload)), key, signature);
  } catch {
    return false;
  }
}

export function scoreIntegrity(
  record: ScoreRecord,
  context: ScoreIntegrityContext,
): { signature: DeviceSignature; flags: ScoreFlag[] } {
  const flags: ScoreFlag[] = [];
  let signature: DeviceSignature = 'none';
  if (record.sig === undefined) flags.push('unsigned');
  if (context.publicKey === null) flags.push('unsigned_device');
  else if (record.sig !== undefined) {
    signature = verifySignature(record, context.publicKey) ? 'valid' : 'invalid';
    if (signature === 'invalid') flags.push('bad_signature');
  }

  if (
    context.predecessor === null
      ? record.prev === '' && context.hasEarlier
      : record.prev !== createHash('sha256').update(context.predecessor).digest('base64url')
  ) {
    flags.push('chain_gap');
  }
  if (record.clock === 'trusted' && Date.parse(record.at) > context.now.getTime() + day) flags.push('clock_future');
  if (context.burst) flags.push('burst');
  if (!context.boardKnown) flags.push('unknown_board');
  return { signature, flags };
}

export function scoreBurstIndexes(records: readonly ScoreRecord[]): Set<number> {
  const timeline = records
    .map(({ at }, index) => ({ time: Date.parse(at), index }))
    .sort((left, right) => left.time - right.time);
  const bursts = new Set<number>();
  let start = 0;
  for (const [end, { time, index }] of timeline.entries()) {
    while (time - timeline[start]!.time >= minute) start += 1;
    if (end - start + 1 > 120) bursts.add(index);
  }
  return bursts;
}
