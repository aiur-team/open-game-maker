import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { b64uDecode } from './bytes.js';
import { isQrAppOrigin } from './qr-format.js';

export const saveQrVersion = 1;
export const SAVE_QR_MAX_INFLATED_BYTES = 65_536;
export const SAVE_QR_MAX_STATIC_URL_BYTES = 213;
export const maxFrameChars = 311;
export const maxFrameBytes = 191;
export const maxFrames = 12;
export const SAVE_QR_MAX_ENVELOPE_BYTES = maxFrameBytes * maxFrames;

export const base45Alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
export const framePattern = /^OGS1\/([0-9A-F]{12})\/([0-9]{2})\/([0-9]{2}):([0-9A-Z $%*+./:-]+)$/u;

export function frameId(envelope: Uint8Array): string {
  return bytesToHex(sha256(envelope).subarray(0, 6)).toUpperCase();
}

export function validEnvelope(envelope: Uint8Array): boolean {
  return envelope.length > 1 && envelope.length <= SAVE_QR_MAX_ENVELOPE_BYTES && envelope[0] === saveQrVersion;
}

export function hasSaveSignature(sig: string | undefined): boolean {
  if (typeof sig !== 'string' || sig.length !== 86) return false;
  try {
    return b64uDecode(sig).length === 64;
  } catch {
    return false;
  }
}

export function validStaticPrefix(urlPrefix: string): boolean {
  // Accept a configured ASCII URL with an empty fragment, including local HTTP origins.
  const match = /^(https?:\/\/[^/?#]+)(?:[/?][!-~]*)?#$/u.exec(urlPrefix);
  return (
    match?.[0] === urlPrefix &&
    /^[!-~]+$/u.test(urlPrefix) &&
    !urlPrefix.includes('\\') &&
    urlPrefix.indexOf('#') === urlPrefix.length - 1 &&
    isQrAppOrigin(match[1]!)
  );
}
