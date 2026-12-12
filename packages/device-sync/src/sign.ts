import * as ed25519 from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';

import { b64uDecode, b64uEncode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';

ed25519.hashes.sha512 = sha512;

export interface Signer {
  readonly publicKey: Uint8Array;
  sign(message: Uint8Array): Uint8Array;
}

export function nobleSigner(seed: Uint8Array): Signer {
  const key = Uint8Array.from(seed);
  return { publicKey: ed25519.getPublicKey(key), sign: (message) => ed25519.sign(message, key) };
}

export function verifyEd25519(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  return ed25519.verify(signature, message, publicKey, { zip215: false });
}

export function signRecord<T extends Record<string, unknown>>(
  record: T,
  signer: Signer,
): Omit<T, 'sig'> & { sig: string } {
  const message = utf8Encode(canonicalize({ ...record, sig: undefined }));
  return { ...record, sig: b64uEncode(signer.sign(message)) };
}

export function verifyRecord(record: Record<string, unknown>, publicKey: Uint8Array): boolean {
  const { sig, ...payload } = record;
  if (typeof sig !== 'string') return false;
  try {
    return verifyEd25519(b64uDecode(sig), utf8Encode(canonicalize(payload)), publicKey);
  } catch {
    return false;
  }
}
