import { mp3Head, mp3Music, wholeFrameAt, type Mp3Head, type Mp3Index } from './mp3.js';
import { MusicStream, type Mp3Bytes } from './stream.js';

/*
 * A long MP3 fetched as it plays: its first bytes say how long it is, and each piece asks for the frames it needs
 * (#4416). Anything unexpected ends in a fetch of the whole file.
 */

/** Holds the tag and the first piece of a 128 kbps track. */
const FIRST_BYTES = 96 * 1024;
const LEAST_BYTES = 64 * 1024;
/** Waits before a failed range is asked for again. */
const RETRY_MS = [500, 1500];
const RANGE_TIMEOUT_MS = 20_000;
const WHOLE_TIMEOUT_MS = 180_000;

/** Fetches the track with the given headers and signal. It throws for an answer that is neither audio nor a 416. */
export type TrackFetch = (init?: RequestInit) => Promise<Response>;

/**
 * The stream of a long MP3 after its first range only. The whole file when the server sends that instead, and null when
 * this file is one to fetch whole or the range failed.
 */
export async function openRanged(get: TrackFetch): Promise<MusicStream | ArrayBuffer | null> {
  let answer: Answer;
  try {
    answer = await ask(get, 0, FIRST_BYTES);
  } catch {
    return null;
  }
  if (answer.whole) return answer.bytes.buffer;
  const head = mp3Head(answer.bytes);
  if (!head || !head.frames) return null;
  const music = mp3Music(head, head.frames);
  const { sampleRate } = head.first;
  if (music.length <= 0 || !MusicStream.streams({ length: music.length, sampleRate })) return null;
  try {
    return MusicStream.from(new RangedMp3(get, head, answer.bytes));
  } catch {
    return null;
  }
}

interface Answer {
  bytes: Uint8Array<ArrayBuffer>;
  whole: boolean;
}

/** `length` bytes from `from` on, or the whole file without them. No bytes: the file ends before `from`. */
async function ask(get: TrackFetch, from?: number, length = 0, signal?: AbortSignal): Promise<Answer> {
  signal?.throwIfAborted();
  const request = new AbortController();
  const abort = () => request.abort(signal?.reason);
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(() => request.abort(), from === undefined ? WHOLE_TIMEOUT_MS : RANGE_TIMEOUT_MS);
  try {
    const response = await get({
      signal: request.signal,
      ...(from === undefined ? {} : { headers: { Range: `bytes=${from}-${from + length - 1}` } }),
    });
    if (response.status === 416 && from !== undefined) return { bytes: new Uint8Array(0), whole: false };
    if (!response.ok) throw new Error(`track: ${response.status}`);
    const whole = response.status !== 206;
    // Another origin may keep this header to itself. Where it can be read, the range must be the one asked for.
    const starts = /^bytes (\d+)-/u.exec(response.headers.get('content-range') ?? '')?.[1];
    if (!whole && starts !== undefined && Number(starts) !== from) throw new Error('track: another range');
    return { bytes: new Uint8Array(await response.arrayBuffer()), whole };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

class NotCuttable extends Error {}

class RangedMp3 implements Mp3Bytes {
  readonly index: Mp3Index;
  bytes: Uint8Array<ArrayBuffer>;
  private held: number;
  private indexed = 0;
  private complete = false;
  private decoded: AudioBuffer | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly get: TrackFetch,
    private readonly head: Mp3Head,
    first: Uint8Array<ArrayBuffer>,
  ) {
    const { sampleRate, channels } = head.first;
    const { samplesPerFrame, frames } = head;
    const offsets = new Uint32Array(frames + 1);
    offsets[0] = head.audio;
    this.index = { sampleRate, channels, samplesPerFrame, offsets, ...mp3Music(head, frames) };
    this.bytes = first;
    this.held = first.length;
    this.walk();
  }

  ready(frame: number, context: BaseAudioContext, signal?: AbortSignal): Promise<AudioBuffer | undefined> {
    // One at a time: two voices of one track must not fetch or append the same bytes twice.
    const next = this.queue.then(() => this.fill(frame, context, signal));
    this.queue = next.catch(() => {});
    return next;
  }

  private async fill(frame: number, context: BaseAudioContext, signal?: AbortSignal) {
    if (this.decoded) return this.decoded;
    try {
      while (this.walk() < frame) await this.more(frame, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (!this.complete) this.take((await ask(this.get, undefined, 0, signal)).bytes);
      try {
        if (this.walk() < frame) throw new NotCuttable('track: fewer frames than its tag says', { cause: error });
      } catch (cannot) {
        if (!(cannot instanceof NotCuttable)) throw cannot;
        this.decoded = await context.decodeAudioData(this.bytes.slice(0, this.held).buffer);
      }
    }
    return this.decoded;
  }

  /** Index the frames that are all there. */
  private walk(): number {
    const { offsets } = this.index;
    const bytes = this.bytes.subarray(0, this.held);
    while (this.indexed < this.head.frames) {
      const at = offsets[this.indexed]!;
      const frame = wholeFrameAt(bytes, at, this.head.first);
      // Four bytes of header are enough to tell that this is no frame; the longest frame is under 2 KiB.
      if (frame === false || (!frame && this.held - at >= 2048)) throw new NotCuttable('track: not a clean MP3');
      if (!frame) break;
      offsets[(this.indexed += 1)] = at + frame.bytes;
    }
    return this.indexed;
  }

  private async more(frame: number, signal?: AbortSignal): Promise<void> {
    if (this.complete) throw new NotCuttable('track: ends early');
    const perFrame = this.indexed ? (this.index.offsets[this.indexed]! - this.head.audio) / this.indexed : 0;
    const wanted = this.index.offsets[this.indexed]! + Math.ceil((frame - this.indexed + 1) * perFrame) - this.held;
    const length = Math.max(LEAST_BYTES, wanted);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const answer = await ask(this.get, this.held, length, signal);
        if (answer.whole) this.take(answer.bytes);
        else if (!answer.bytes.length) throw new NotCuttable('track: ends early');
        else this.append(answer.bytes);
        return;
      } catch (error) {
        signal?.throwIfAborted();
        const wait = RETRY_MS[attempt];
        if (error instanceof NotCuttable || wait === undefined) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
        signal?.throwIfAborted();
      }
    }
  }

  private take(whole: Uint8Array<ArrayBuffer>): void {
    this.bytes = whole;
    this.held = whole.length;
    this.complete = true;
  }

  private append(part: Uint8Array): void {
    const end = this.held + part.length;
    if (end > this.bytes.length) {
      const room = new Uint8Array(Math.max(end, this.head.size, this.bytes.length * 2));
      room.set(this.bytes.subarray(0, this.held));
      this.bytes = room;
    }
    this.bytes.set(part, this.held);
    this.held = end;
  }
}
