import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

import { IMPORTED_SAVE_MAX_BYTES } from '@ogm/contracts';

const decode = promisify(gunzip);
const encode = promisify(gzip);
const headerBytes = 10;
const extraFlag = 4;
// RFC 1952 extra field: XLEN (6), subfield ID (OG), LEN (2), subfield data (M1).
const marker = Buffer.from([6, 0, 0x4f, 0x47, 2, 0, 0x4d, 0x31]);
const previousMarker = Buffer.from([4, 0, 0x4f, 0x47, 0x4d, 0x31]);

export function isImportedGzip(payload: Uint8Array): boolean {
  if (payload.byteLength < headerBytes + previousMarker.length || payload[0] !== 0x1f || payload[1] !== 0x8b)
    return false;
  if (!(payload[3]! & extraFlag)) return false;
  return (
    Buffer.from(payload.subarray(headerBytes, headerBytes + marker.length)).equals(marker) ||
    Buffer.from(payload.subarray(headerBytes, headerBytes + previousMarker.length)).equals(previousMarker)
  );
}

export async function decodeImportedGzip(payload: Uint8Array): Promise<Buffer> {
  return decode(payload, { maxOutputLength: IMPORTED_SAVE_MAX_BYTES });
}

/** Add a gzip extra field, so listing and fetching never inflate a save merely to identify it. */
export async function encodeImportedGzip(payload: Uint8Array): Promise<Buffer> {
  const compressed = await encode(payload);
  const header = Buffer.from(compressed.subarray(0, headerBytes));
  header[3] = header[3]! | extraFlag;
  return Buffer.concat([header, marker, compressed.subarray(headerBytes)]);
}
