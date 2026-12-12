import { SaveRecordSchema, type SaveRecord } from '@ogm/contracts/scores';
import { Z_FINISH, Z_OK, Z_STREAM_END, ZStream, zlibInflate, zlibInflateEnd, zlibInflateInit2 } from 'pako';

import { b64uDecode, utf8Decode, utf8Encode } from './bytes.js';
import { canonicalize } from './jcs.js';
import {
  base45Alphabet,
  frameId,
  framePattern,
  hasSaveSignature,
  maxFrameBytes,
  maxFrameChars,
  maxFrames,
  SAVE_QR_MAX_ENVELOPE_BYTES,
  SAVE_QR_MAX_INFLATED_BYTES,
  validEnvelope,
  validStaticPrefix,
} from './save-qr-format.js';

function inflateRecord(compressed: Uint8Array): Uint8Array | null {
  const stream = new ZStream();
  // A fixed output buffer bounds inflation. The extra byte detects a stream
  // that exceeds the cap even if it ends cleanly at the buffer boundary.
  const output = new Uint8Array(SAVE_QR_MAX_INFLATED_BYTES + 1);
  stream.input = compressed;
  stream.avail_in = compressed.length;
  stream.output = output;
  stream.avail_out = output.length;
  if (zlibInflateInit2(stream, -15) !== Z_OK) return null;
  try {
    if (zlibInflate(stream, Z_FINISH) !== Z_STREAM_END) return null;
    if (stream.avail_in !== 0 || stream.next_out > SAVE_QR_MAX_INFLATED_BYTES) return null;
    return output.subarray(0, stream.next_out);
  } finally {
    zlibInflateEnd(stream);
  }
}

/** Decode and validate the original record. Verify its signature with the paired device key before import. */
export function decodeSaveQrEnvelope(envelope: Uint8Array): SaveRecord | null {
  if (!validEnvelope(envelope)) return null;
  try {
    const bytes = inflateRecord(envelope.subarray(1));
    if (!bytes) return null;
    const parsed = SaveRecordSchema.safeParse(JSON.parse(utf8Decode(bytes)));
    if (!parsed.success || !hasSaveSignature(parsed.data.sig)) return null;
    const canonical = utf8Encode(canonicalize(parsed.data));
    if (canonical.length !== bytes.length || canonical.some((byte, index) => byte !== bytes[index])) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/** Read the configured save-claim link and enforce the envelope bound before decoding Base64url. */
export function decodeSaveQrStatic(url: string, urlPrefix: string): SaveRecord | null {
  if (
    url.length > urlPrefix.length + Math.ceil((SAVE_QR_MAX_ENVELOPE_BYTES * 4) / 3) ||
    !validStaticPrefix(urlPrefix) ||
    !url.startsWith(urlPrefix)
  ) {
    return null;
  }
  try {
    return decodeSaveQrEnvelope(b64uDecode(url.slice(urlPrefix.length)));
  } catch {
    return null;
  }
}

function decodeBase45(text: string): Uint8Array | null {
  if (text.length % 3 === 1) return null;
  const size = Math.floor((text.length * 2) / 3);
  if (size > maxFrameBytes) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (let index = 0; index < text.length; index += 3) {
    // framePattern has already checked the alphabet.
    const low = base45Alphabet.indexOf(text[index]!);
    const middle = base45Alphabet.indexOf(text[index + 1]!);
    const high = text[index + 2];
    const value = low + 45 * middle + (high === undefined ? 0 : 45 * 45 * base45Alphabet.indexOf(high));
    if (high === undefined) {
      if (value > 0xff) return null;
      bytes[offset++] = value;
    } else {
      if (value > 0xffff) return null;
      bytes[offset++] = value >> 8;
      bytes[offset++] = value & 0xff;
    }
  }
  return bytes;
}

/** Collect one transfer. Start a new collector for a new scan session. */
export class SaveQrCollector {
  #id: string | undefined;
  #count = 0;
  #parts = new Map<number, Uint8Array>();
  #closed = false;

  /** Return the decoded record once. A conflicting transfer closes this session. */
  push(frame: string): SaveRecord | null {
    if (this.#closed || frame.length > maxFrameChars) return null;
    const match = framePattern.exec(frame);
    if (!match || match[0] !== frame) return null;
    const [, id, part, total, body] = match;
    const index = Number(part);
    const count = Number(total);
    if (index < 1 || count < index || count > maxFrames) return null;
    const bytes = decodeBase45(body!);
    if (!bytes) return null;

    if (this.#id === undefined) {
      this.#id = id;
      this.#count = count;
    } else if (id !== this.#id || count !== this.#count) {
      return this.#close();
    }
    const previous = this.#parts.get(index);
    if (previous) {
      if (bytes.length !== previous.length || bytes.some((byte, offset) => byte !== previous[offset])) {
        return this.#close();
      }
      return null;
    }

    this.#parts.set(index, bytes);
    if (this.#parts.size !== count) return null;
    let size = 0;
    for (const chunk of this.#parts.values()) size += chunk.length;
    const envelope = new Uint8Array(size);
    let offset = 0;
    for (let part = 1; part <= count; part += 1) {
      const chunk = this.#parts.get(part)!;
      envelope.set(chunk, offset);
      offset += chunk.length;
    }
    this.#close();
    return frameId(envelope) === id ? decodeSaveQrEnvelope(envelope) : null;
  }

  #close(): null {
    this.#closed = true;
    this.#parts.clear();
    return null;
  }
}
