import type { ScoreRecord } from '@ogm/contracts/scores';
import qrcode from 'qrcode-generator';

import { b64uDecode, b64uEncode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';
import {
  MAX_SCORE_CLAIM_PAYLOAD_LENGTH,
  MAX_SCORE_CLAIM_URL_LENGTH,
  scoreClaimSignatureBytes,
  scoreClaimVersion,
} from './qr-format.js';

/** Transport one existing signature and every signed field in a compact v1 tuple. */
export function encodeScoreClaim(record: ScoreRecord): string {
  const { device, seq, game, build, profile, player, board, value, at, clock, prev, release, run, sig } = record;
  if (record.v !== scoreClaimVersion || record.type !== 'score' || record.id !== `${device}:${seq}`) {
    throw new TypeError('Invalid score claim record identity');
  }
  const signature = sig === undefined ? null : b64uDecode(sig);
  if (signature?.length !== scoreClaimSignatureBytes) throw new TypeError('A score claim requires a signed record');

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
  bytes[0] = scoreClaimVersion;
  bytes.set(fields, 1);
  bytes.set(signature, 1 + fields.length);
  return b64uEncode(bytes);
}

export function scoreClaimUrl(appBase: string, record: ScoreRecord): string {
  // QuickJS does not provide the browser URL global. Accept an ASCII HTTP(S) origin only.
  const origin = /^https?:\/\/(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::(\d{1,5}))?\/?$/iu.exec(appBase);
  if (!origin || origin[0] !== appBase || Number(origin[1]) > 65_535)
    throw new TypeError('Invalid score claim app origin');
  const url = `${appBase.replace(/\/$/u, '')}/s#${encodeScoreClaim(record)}`;
  if (url.length > MAX_SCORE_CLAIM_URL_LENGTH) throw new RangeError('Score claim URL is too large for a QR code');
  return url;
}

/** Row-major dark modules. Reserve a light border of at least four modules when drawing. */
export function scoreClaimQr(appBase: string, record: ScoreRecord): boolean[][] {
  return renderQrModules(scoreClaimUrl(appBase, record), 'Byte');
}

/** Row-major dark modules at error correction level M. */
export function renderQrModules(text: string, mode: 'Byte' | 'Alphanumeric'): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text, mode);
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}
