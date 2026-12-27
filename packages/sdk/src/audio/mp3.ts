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
}

const RATES = [44_100, 48_000, 32_000];
const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** Every decoder's own delay, by the convention the Info tag is written for. */
const DECODER_DELAY = 529;

export interface Frame {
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

function skipId3(bytes: Uint8Array): number {
  if (ascii(bytes, 0, 3) !== 'ID3') return 0;
  const size = [6, 7, 8, 9].reduce((sum, at) => sum * 128 + (bytes[at]! & 0x7f), 0);
  return size + 10 + (bytes[5]! & 0x10 ? 10 : 0);
}

/** What the first frame and its tag say, before the other frames are read. */
export interface Mp3Head {
  first: Frame;
  samplesPerFrame: number;
  /** Byte offset of the first audio frame. */
  audio: number;
  delay: number;
  padding: number;
  /** Audio frames and bytes from the tag on, as the tag counts them: 0 when it does not say. */
  frames: number;
  size: number;
}

export function mp3Head(bytes: Uint8Array): Mp3Head | null {
  const at = skipId3(bytes);
  const first = frameAt(bytes, at);
  if (!first) return null;
  const { mpeg1, channels } = first;
  const head = { first, samplesPerFrame: mpeg1 ? 1152 : 576, audio: at, delay: 0, padding: 0, frames: 0, size: 0 };

  // The first frame can be a silent one that carries the tag with the encoder's delay and padding.
  const tag = at + 4 + (mpeg1 ? (channels === 1 ? 17 : 32) : channels === 1 ? 9 : 17);
  if (['Xing', 'Info'].includes(ascii(bytes, tag, 4))) {
    const flags = bytes[tag + 7]!;
    const count = (from: number) => new DataView(bytes.buffer, bytes.byteOffset + from, 4).getUint32(0);
    if (flags & 1 && tag + 12 <= bytes.length) head.frames = count(tag + 8);
    const sizeAt = tag + 8 + (flags & 1 ? 4 : 0);
    if (flags & 2 && sizeAt + 4 <= bytes.length) head.size = at + count(sizeAt);
    const lame = tag + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    if (/^La[mv]/iu.test(ascii(bytes, lame, 3))) {
      const packed = (bytes[lame + 21]! << 16) | (bytes[lame + 22]! << 8) | bytes[lame + 23]!;
      head.delay = packed >> 12;
      head.padding = packed & 0xfff;
    }
    head.audio += first.bytes;
  }
  return head;
}

/** Where `frames` whole frames of audio put the music. */
export function mp3Music({ samplesPerFrame, delay, padding }: Mp3Head, frames: number) {
  return {
    start: delay ? delay + DECODER_DELAY : 0,
    length: frames * samplesPerFrame - (delay ? delay + padding : 0),
  };
}

/** The frame at `at` when all of it is there. Null when it is not, and false when its format differs from the first. */
export function wholeFrameAt(bytes: Uint8Array, at: number, { sampleRate, channels }: Frame): Frame | null | false {
  const frame = frameAt(bytes, at);
  if (!frame || at + frame.bytes > bytes.length) return null;
  return frame.sampleRate === sampleRate && frame.channels === channels && frame;
}

/** Null for anything but a clean MP3 with one format from its first frame to its last: decode that whole. */
export function indexMp3(data: ArrayBuffer): Mp3Index | null {
  const bytes = new Uint8Array(data);
  const head = mp3Head(bytes);
  if (!head) return null;
  const { first, samplesPerFrame } = head;
  const { sampleRate, channels } = first;
  let at = head.audio;
  const offsets: number[] = [at];
  while (at < bytes.length) {
    const frame = wholeFrameAt(bytes, at, first);
    if (frame === false) return null;
    if (!frame) break;
    at += frame.bytes;
    offsets.push(at);
  }
  // What follows the last frame is a tag of a few hundred bytes. More means that the index lost its way.
  if (offsets.length < 2 || (bytes.length - at > 4096 && ascii(bytes, at, 4) !== 'APET')) return null;
  const music = mp3Music(head, offsets.length - 1);
  if (music.length <= 0) return null;
  return { sampleRate, channels, samplesPerFrame, offsets: Uint32Array.from(offsets), ...music };
}
