/**
 * Makes a design safe for this public repository (#3945): every picture, clip or sound that isn't listed as ours in
 * prototypes/ui/own-pictures.json is treated as paid art. Pictures become a grey box of the same pixel size, clips and
 * sounds become empty. Email and private tailnet addresses are replaced too. An unknown picture is grey, never published.
 */
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The pixel size of a PNG, JPEG, WebP or GIF; null for anything else. */
export function pictureSize(b) {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 4) === 'GIF8') return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    const bits = b.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    const marker = b[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
  }
  return null;
}

const GREY_NOTE = 'Comment\0grey box instead of a picture that is not ours';

/** A flat grey PNG of the given size. */
export function greyBox([width, height]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; /* 8 bits, greyscale */
  const row = Buffer.alloc(width + 1, 0x80);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('tEXt', Buffer.from(GREY_NOTE, 'latin1')),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const isFont = (b) =>
  ['wOF2', 'wOFF', 'OTTO', 'true'].includes(b.toString('latin1', 0, 4)) || b.readUInt32BE(0) === 0x00010000;
const isMedia = (b) =>
  b.toString('latin1', 4, 8) === 'ftyp' ||
  ['OggS', 'RIFF', 'fLaC'].includes(b.toString('latin1', 0, 4)) ||
  b.toString('latin1', 0, 3) === 'ID3' ||
  (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) ||
  b.readUInt32BE(0) === 0x1a45dfa3;

/** Smaller than any phone screenshot: such a picture is a sprite, an icon, a cover or a portrait, not a screen of ours. */
const SCREEN = 780;

/** Whether a picture may be a single image out of a bought pack: small, not listed as ours and not a grey box. */
export function maybePackPicture(bytes, own) {
  const size = pictureSize(bytes);
  return Boolean(size) && Math.max(...size) < SCREEN && !own.has(sha256(bytes)) && !bytes.includes(GREY_NOTE);
}

/** The bytes to publish for one file: itself when it is ours, a font or text; otherwise its grey stand-in. */
export function publicBytes(bytes, own) {
  if (bytes.length < 30 || own.has(sha256(bytes)) || bytes.includes(GREY_NOTE)) return { bytes, grey: false };
  const size = pictureSize(bytes);
  if (size) return { bytes: greyBox(size), grey: true };
  if (!isFont(bytes) && isMedia(bytes)) return { bytes: Buffer.alloc(0), grey: true };
  return { bytes, grey: false };
}

/** A page's text with its embedded base64 pictures and private addresses made public. */
export function publicText(text, own) {
  let grey = 0;
  const safe = text
    .replace(/[A-Za-z0-9+/]{120,}={0,2}/g, (encoded) => {
      const result = publicBytes(Buffer.from(encoded, 'base64'), own);
      if (!result.grey) return encoded;
      grey += 1;
      return result.bytes.toString('base64');
    })
    .replace(/[\w-]+(?:\.[\w-]+)*\.ts\.net\b/g, 'tailnet-host.invalid')
    .replace(/[\w.+-]+@(?!example\.com)[\w-]+(?:\.[\w-]+)*\.(?:com|games|net|org|dev|io)\b/g, 'someone@example.com')
    .replace(/\/home\/[\w-]+/g, '$HOME');
  return { text: safe, grey };
}
