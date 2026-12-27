import { vi } from 'vitest';

import type { MusicStream } from '../stream.js';
import { FakeAudioBuffer, FakeAudioContext, FakeGainNode } from './fake-audio.js';

export const RATE = 48_000;
export const SAMPLES = 1152;
/** 128 kbps, 48 kHz, stereo. */
export const FRAME_BYTES = 384;

/** Silent frames, each with its own number in its body, after an Info tag as LAME and ffmpeg write it. */
export function mp3(
  frames: number,
  { delay = 576, padding = 1000, id3 = true, tag = true, count = false } = {},
): ArrayBuffer {
  const parts: Uint8Array[] = [];
  if (id3) parts.push(Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...new Array<number>(20).fill(0)]));
  const frame = () => {
    const bytes = new Uint8Array(FRAME_BYTES);
    bytes.set([0xff, 0xfb, 0x94, 0x00]);
    return bytes;
  };
  if (tag) {
    const info = frame();
    info.set(new TextEncoder().encode('Info'), 36);
    let lame = 44;
    if (count) {
      // Flags for the frame and byte counts, as ffmpeg and LAME write them.
      info[43] = 3;
      const view = new DataView(info.buffer);
      view.setUint32(44, frames);
      view.setUint32(48, (frames + 1) * FRAME_BYTES);
      lame = 52;
    }
    info.set(new TextEncoder().encode('Lavc61'), lame);
    const packed = (delay << 12) | padding;
    info.set([packed >> 16, (packed >> 8) & 255, packed & 255], lame + 21);
    parts.push(info);
  }
  for (let number = 0; number < frames; number += 1) {
    const bytes = frame();
    new DataView(bytes.buffer).setUint32(100, number);
    parts.push(bytes);
  }
  parts.push(new TextEncoder().encode('TAG'.padEnd(128)));
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all.buffer;
}

/**
 * A decoder whose sample n of the file has the value n, and that drops the first `lost` frames it is given, as some do
 * when the frames before them are missing.
 */
export class Context extends FakeAudioContext {
  override sampleRate = RATE;
  lost = 0;
  decodes: number[] = [];
  override async decodeAudioData(bytes?: ArrayBuffer): Promise<FakeAudioBuffer> {
    const frames = bytes!.byteLength / FRAME_BYTES;
    const first = new DataView(bytes!).getUint32(100) + this.lost;
    this.decodes.push(frames);
    const buffer = new FakeAudioBuffer((frames - this.lost) * SAMPLES, RATE, 2);
    for (const channel of buffer.channels) for (let i = 0; i < channel.length; i += 1) channel[i] = first * SAMPLES + i;
    return buffer;
  }
}

export const seconds = (value: number) => Math.ceil((value * RATE) / SAMPLES);

/** Let the context play until then. */
export async function heard(context: Context, until: number): Promise<void> {
  while (context.currentTime < until) {
    await vi.advanceTimersByTimeAsync(500);
    context.currentTime += 0.5;
  }
}
/** What was heard: one value per context sample, from the first start on. */
export function render(context: Context): { origin: number; sound: Float32Array } {
  const starts = context.sources.map((source) => source.starts[0]![0]);
  const origin = starts[0]!;
  const last = context.sources.at(-1)!;
  const sound = new Float32Array(Math.round((starts.at(-1)! - origin) * RATE) + last.buffer!.length);
  context.sources.forEach((source, index) => {
    const at = Math.round((starts[index]! - origin) * RATE);
    const piece = source.buffer!.channels[0]!;
    for (let i = 0; i < piece.length; i += 1) sound[at + i]! += piece[i]!;
  });
  return { origin, sound };
}
export async function play(context: Context, stream: MusicStream, options = {}) {
  const voice = await stream.prepare(context as unknown as AudioContext, options);
  voice.start(new FakeGainNode() as unknown as AudioNode);
  return voice;
}
