import type { SaveRecord } from '@ogm/contracts/scores';
import { deflateRaw } from 'pako';

import { b64uEncode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';
import { renderQrModules } from './qr.js';
import {
  base45Alphabet,
  frameId,
  framePattern,
  hasSaveSignature,
  maxFrameBytes,
  maxFrameChars,
  SAVE_QR_MAX_ENVELOPE_BYTES,
  SAVE_QR_MAX_INFLATED_BYTES,
  SAVE_QR_MAX_STATIC_URL_BYTES,
  saveQrVersion,
  validEnvelope,
  validStaticPrefix,
} from './save-qr-format.js';

export { SAVE_QR_MAX_ENVELOPE_BYTES, SAVE_QR_MAX_INFLATED_BYTES, SAVE_QR_MAX_STATIC_URL_BYTES };

/** Preserve the complete signed record. A null result requests SD or Wi-Fi export. */
export function encodeSaveQrEnvelope(record: SaveRecord): Uint8Array | null {
  if (!hasSaveSignature(record.sig)) return null;
  const json = canonicalize(record);
  if (json.length > SAVE_QR_MAX_INFLATED_BYTES) return null;
  const bytes = utf8Encode(json);
  if (bytes.length > SAVE_QR_MAX_INFLATED_BYTES) return null;

  const compressed = deflateRaw(bytes, { level: 9 });
  if (compressed.length + 1 > SAVE_QR_MAX_ENVELOPE_BYTES) return null;
  const envelope = new Uint8Array(compressed.length + 1);
  envelope[0] = saveQrVersion;
  envelope.set(compressed, 1);
  return envelope;
}

/** Format the bounded link representation before checking its display budget. */
export function formatSaveQrStaticLink(envelope: Uint8Array, urlPrefix: string): string | null {
  if (!validEnvelope(envelope) || !validStaticPrefix(urlPrefix)) return null;
  return urlPrefix + b64uEncode(envelope);
}

/** Select a single V10-M link when it fits at the configured URL length. */
export function encodeSaveQrStatic(envelope: Uint8Array, urlPrefix: string): string | null {
  const url = formatSaveQrStaticLink(envelope, urlPrefix);
  return url !== null && url.length <= SAVE_QR_MAX_STATIC_URL_BYTES ? url : null;
}

function encodeBase45(bytes: Uint8Array): string {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 2) {
    const first = bytes[offset]!;
    const second = bytes[offset + 1];
    const value = second === undefined ? first : first * 256 + second;
    const quotient = Math.floor(value / 45);
    text += base45Alphabet[value % 45]! + base45Alphabet[quotient % 45]!;
    if (second !== undefined) text += base45Alphabet[Math.floor(quotient / 45)]!;
  }
  return text;
}

/** Number ascending chunks of at most 191 bytes for alphanumeric V10-M QR codes. */
export function encodeSaveQrFrames(envelope: Uint8Array): string[] | null {
  if (!validEnvelope(envelope)) return null;
  const id = frameId(envelope);
  const count = Math.ceil(envelope.length / maxFrameBytes);
  const total = String(count).padStart(2, '0');
  return Array.from({ length: count }, (_, index) => {
    const offset = index * maxFrameBytes;
    const part = String(index + 1).padStart(2, '0');
    return `OGS1/${id}/${part}/${total}:${encodeBase45(envelope.subarray(offset, offset + maxFrameBytes))}`;
  });
}

/** Render dark modules. The caller draws the light four-module quiet zone. */
export function renderSaveQr(text: string): boolean[][] | null {
  if (text.startsWith('OGS1/')) {
    if (text.length > maxFrameChars || framePattern.exec(text)?.[0] !== text) return null;
    return renderQrModules(text, 'Alphanumeric', 10);
  }
  if (text.length > SAVE_QR_MAX_STATIC_URL_BYTES || /^[!-~]+$/u.exec(text)?.[0] !== text) return null;
  return renderQrModules(text, 'Byte');
}
