import { recordId, ScoreRecordSchema, type ScoreRecord } from '@ogm/contracts/scores';

import { b64uDecode, b64uEncode, utf8Decode, utf8Encode } from './bytes.js';
import { MAX_SCORE_CLAIM_PAYLOAD_LENGTH, scoreClaimSignatureBytes, scoreClaimVersion } from './qr-format.js';
import { canonicalize } from './jcs.js';

export { MAX_SCORE_CLAIM_PAYLOAD_LENGTH } from './qr-format.js';

/** Decode the original record. Its signature must still be verified against the device's bound key. */
export function decodeScoreClaim(payload: string): ScoreRecord {
  if (payload.length > MAX_SCORE_CLAIM_PAYLOAD_LENGTH) throw new RangeError('Score claim QR payload is too large');
  const bytes = b64uDecode(payload);
  if (bytes[0] !== scoreClaimVersion || bytes.length <= 1 + scoreClaimSignatureBytes)
    throw new TypeError('Invalid score claim QR version or size');

  const fieldBytes = bytes.subarray(1, -scoreClaimSignatureBytes);
  const json = utf8Decode(fieldBytes);
  const fields: unknown = JSON.parse(json);
  if (!Array.isArray(fields) || fields.length !== 13) throw new TypeError('Invalid score claim QR fields');
  const encoded = utf8Encode(canonicalize(fields));
  if (encoded.length !== fieldBytes.length || encoded.some((byte, index) => byte !== fieldBytes[index])) {
    throw new TypeError('Invalid score claim QR encoding');
  }
  const [device, seq, game, build, profile, player, board, value, at, clock, prev, release, run] = fields as unknown[];
  if (typeof device !== 'string' || typeof seq !== 'number') throw new TypeError('Invalid score claim QR identity');
  return ScoreRecordSchema.parse({
    v: scoreClaimVersion,
    type: 'score',
    id: recordId(device, seq),
    device,
    seq,
    game,
    build,
    profile,
    player,
    board,
    value,
    at,
    clock,
    prev,
    ...(release === null ? {} : { release }),
    ...(run === null ? {} : { run }),
    sig: b64uEncode(bytes.subarray(-scoreClaimSignatureBytes)),
  });
}
