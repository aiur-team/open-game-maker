import { recordId, ScoreRecordSchema, type ScoreRecord } from '@ogm/contracts/scores';
import qrcode from 'qrcode-generator';

import { b64uDecode, b64uEncode, utf8Decode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';

const version = 1;
const signatureBytes = 64;
// Keep the complete ASCII URL within a version 19 QR symbol at correction level M.
const maxUrlLength = 624;
export const MAX_SCORE_CLAIM_PAYLOAD_LENGTH = 512;

/** Transport one existing signature and every signed field in a compact v1 tuple. */
export function encodeScoreClaim(input: ScoreRecord): string {
  const { device, seq, game, build, profile, player, board, value, at, clock, prev, release, run, sig } =
    ScoreRecordSchema.parse(input);
  const signature = sig === undefined ? null : b64uDecode(sig);
  if (signature?.length !== signatureBytes) throw new TypeError('A score claim requires a signed record');

  const fields = utf8Encode(
    canonicalize([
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
      release ?? null,
      run ?? null,
    ]),
  );
  const byteLength = 1 + fields.length + signature.length;
  if (Math.ceil((byteLength * 4) / 3) > MAX_SCORE_CLAIM_PAYLOAD_LENGTH) {
    throw new RangeError('Score record is too large for a QR claim');
  }
  const bytes = new Uint8Array(byteLength);
  bytes[0] = version;
  bytes.set(fields, 1);
  bytes.set(signature, 1 + fields.length);
  return b64uEncode(bytes);
}

/** Decode the original record. Its signature must still be verified against the device's bound key. */
export function decodeScoreClaim(payload: string): ScoreRecord {
  if (payload.length > MAX_SCORE_CLAIM_PAYLOAD_LENGTH) throw new RangeError('Score claim QR payload is too large');
  const bytes = b64uDecode(payload);
  if (bytes[0] !== version || bytes.length <= 1 + signatureBytes)
    throw new TypeError('Invalid score claim QR version or size');

  const fieldBytes = bytes.subarray(1, -signatureBytes);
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
    v: 1,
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
    sig: b64uEncode(bytes.subarray(-signatureBytes)),
  });
}

export function scoreClaimUrl(appBase: string, record: ScoreRecord): string {
  // QuickJS does not provide the browser URL global. Accept an ASCII HTTP(S) origin only.
  const origin = /^https?:\/\/(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::(\d{1,5}))?\/?$/iu.exec(appBase);
  if (!origin || origin[0] !== appBase || Number(origin[1]) > 65_535)
    throw new TypeError('Invalid score claim app origin');
  const url = `${appBase.replace(/\/$/u, '')}/s#${encodeScoreClaim(record)}`;
  if (url.length > maxUrlLength) throw new RangeError('Score claim URL is too large for a QR code');
  return url;
}

/** Row-major dark modules. Reserve a light border of at least four modules when drawing. */
export function scoreClaimQr(appBase: string, record: ScoreRecord): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(scoreClaimUrl(appBase, record), 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}
