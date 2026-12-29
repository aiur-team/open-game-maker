/** Where an MP3's frames lie, so that a part of it can be decoded alone. */
export interface Mp3Index {
  sampleRate: number;
  channels: number;
  samplesPerFrame: number;
  /** Byte offset of each audio frame, and the end of the last one. */
  offsets: Uint32Array;
  /** The first sample that is music, after the encoder's and decoder's delay. */
  start: number;
  /** Samples of music per channel. */
  length: number;
  /** Audio frames in the whole file, also when only its first bytes were indexed. */
  frames: number;
}

const RATES = [44_100, 48_000, 32_000];
const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** Every decoder's own delay, by the convention the Info tag is written for. */
const DECODER_DELAY = 529;

interface Frame {
  mpeg1: boolean;
  sampleRate: number;
  channels: number;
  bytes: number;
}

function frameAt(bytes: Uint8Array, at: number): Frame | null {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe6) !== 0xe2) return null; // sync, layer III
  const version = (bytes[at + 1]! >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
  const bitrate = bytes[at + 2]! >> 4;
  const rate = (bytes[at + 2]! >> 2) & 3;
  if (version === 1 || rate === 3 || bitrate === 0 || bitrate === 15) return null;
  const mpeg1 = version === 3;
  const sampleRate = RATES[rate]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const kbps = (mpeg1 ? KBPS_1 : KBPS_2)[bitrate]!;
  const padding = (bytes[at + 2]! >> 1) & 1;
  return {
    mpeg1,
    sampleRate,
    channels: bytes[at + 3]! >> 6 === 3 ? 1 : 2,
    bytes: Math.floor(((mpeg1 ? 144_000 : 72_000) * kbps) / sampleRate) + padding,
  };
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** Where an ID3v2 tag at the start ends (0 without one). */
export function skipId3(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'ID3') return 0;
  const size = [6, 7, 8, 9].reduce((sum, at) => sum * 128 + (bytes[at]! & 0x7f), 0);
  return size + 10 + (bytes[5]! & 0x10 ? 10 : 0);
}

/**
 * Null for anything but a clean MP3 with one format from its first frame to its last: decode that whole. When `partial`,
 * data is the first bytes of a longer file: its frames are indexed as far as they go, and its length is the one its
 * tag names (null without one).
 */
export function indexMp3(data: ArrayBuffer, partial = false): Mp3Index | null {
  const bytes = new Uint8Array(data);
  let at = skipId3(bytes);
  const first = frameAt(bytes, at);
  if (!first) return null;
  const { mpeg1, sampleRate, channels } = first;
  const samplesPerFrame = mpeg1 ? 1152 : 576;

  // The first frame can be a silent one that carries the tag with the encoder's delay and padding.
  const tag = at + 4 + (mpeg1 ? (channels === 1 ? 17 : 32) : channels === 1 ? 9 : 17);
  let delay = 0;
  let padding = 0;
  let named = 0;
  if (['Xing', 'Info'].includes(ascii(bytes, tag, 4))) {
    const flags = bytes[tag + 7]!;
    if (flags & 1) named = new DataView(data).getUint32(tag + 8);
    const lame = tag + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    if (/^La[mv]/iu.test(ascii(bytes, lame, 3))) {
      const packed = (bytes[lame + 21]! << 16) | (bytes[lame + 22]! << 8) | bytes[lame + 23]!;
      delay = packed >> 12;
      padding = packed & 0xfff;
    }
    at += first.bytes;
  }

  const offsets: number[] = [at];
  while (at < bytes.length) {
    const frame = frameAt(bytes, at);
    if (!frame || at + frame.bytes > bytes.length) break;
    if (frame.sampleRate !== sampleRate || frame.channels !== channels) return null;
    at += frame.bytes;
    offsets.push(at);
  }
  // What follows the last frame is a tag of a few hundred bytes. More means that the index lost its way.
  if (offsets.length < 2 || (!partial && bytes.length - at > 4096 && ascii(bytes, at, 4) !== 'APET')) return null;
  if (partial && !named) return null;
  const frames = partial ? named : offsets.length - 1;
  const start = delay ? delay + DECODER_DELAY : 0;
  const length = frames * samplesPerFrame - (delay ? delay + padding : 0);
  if (length <= 0) return null;
  return { sampleRate, channels, samplesPerFrame, offsets: Uint32Array.from(offsets), start, length, frames };
}
