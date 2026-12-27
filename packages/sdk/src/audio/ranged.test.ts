import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openRanged } from './ranged.js';
import { MusicStream } from './stream.js';
import { Context, FRAME_BYTES, RATE, heard, mp3, play, render, seconds } from './test/stream-fixture.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Asked {
  from: number | undefined;
  to: number | undefined;
  signal: AbortSignal;
}

/** A server of one file that answers ranges, unless told otherwise. */
function server(file: ArrayBuffer) {
  const asked: Asked[] = [];
  const state: { answer: (request: Asked) => 'fail' | 'whole' | 'hang' | undefined } = { answer: () => undefined };
  const get = vi.fn(async (init?: RequestInit) => {
    const range = /bytes=(\d+)-(\d+)/u.exec((init?.headers as Record<string, string> | undefined)?.['Range'] ?? '');
    const request = { from: range && Number(range[1]), to: range && Number(range[2]), signal: init!.signal! };
    const one = { ...request, from: request.from ?? undefined, to: request.to ?? undefined };
    asked.push(one);
    const how = state.answer(one);
    if (how === 'fail') throw new TypeError('network');
    if (how === 'hang')
      await new Promise((_, reject) => one.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    if (one.from === undefined || how === 'whole') return new Response(file.slice(0));
    if (one.from >= file.byteLength) return new Response(null, { status: 416 });
    return new Response(file.slice(one.from, one.to! + 1), { status: 206 });
  });
  /** Bytes read by range: how far into the file the track has been fetched. */
  const reach = () => Math.max(...asked.map((request) => Math.min(request.to ?? 0, file.byteLength)));
  return { get, asked, state, reach, wholes: () => asked.filter((request) => request.from === undefined).length };
}

const LONG = () => mp3(seconds(300), { count: true });
const START = 576 + 529;

/** What the stream of the whole file plays, to compare a fetched one against. */
async function reference(file: ArrayBuffer, until: number): Promise<Float32Array> {
  const context = new Context();
  const voice = await play(context, MusicStream.open(file.slice(0))!);
  await heard(context, until);
  voice.stop();
  return render(context).sound;
}

async function opened(file: ArrayBuffer) {
  const web = server(file);
  const stream = (await openRanged(web.get)) as MusicStream;
  return { web, stream, context: new Context() };
}

describe('a long MP3 fetched in ranges', () => {
  it('starts after its first bytes and reads on only as the playhead nears them', async () => {
    const file = LONG();
    const { web, stream, context } = await opened(file);
    expect(stream).toBeInstanceOf(MusicStream);
    expect(stream.duration).toBeCloseTo(MusicStream.open(file.slice(0))!.duration, 6);
    const voice = await stream.prepare(context as unknown as AudioContext);
    expect(web.asked).toHaveLength(1);
    expect(web.reach()).toBeLessThan(100 * 1024);

    voice.start({} as AudioNode);
    await vi.advanceTimersByTimeAsync(5000);
    // The context stands still: a few pieces ahead and no more, however long it takes.
    const ahead = web.reach();
    expect(ahead).toBeLessThan(40 * 48_000 * 0.34);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(web.reach()).toBe(ahead);

    await heard(context, 100);
    const bytesPerSecond = (RATE / 1152) * FRAME_BYTES;
    expect(web.reach()).toBeGreaterThan(100 * bytesPerSecond);
    expect(web.reach()).toBeLessThan(140 * bytesPerSecond);
    expect(web.wholes()).toBe(0);
  });

  it('plays the same samples as the whole file, to the end and round again', async () => {
    const file = mp3(seconds(60), { count: true });
    const { stream, context, web } = await opened(file);
    await play(context, stream);
    await heard(context, 90);
    const { sound } = render(context);
    const whole = await reference(file, 90);
    expect(sound).toHaveLength(whole.length);
    expect(sound.findIndex((value, at) => value !== whole[at])).toBe(-1);
    expect(web.wholes()).toBe(0);
  });
});

describe('a range that goes wrong', () => {
  it('asks a failed range again', async () => {
    const { web, stream, context } = await opened(LONG());
    let failures = 2;
    web.state.answer = ({ from }) => (from && failures-- > 0 ? 'fail' : undefined);
    await play(context, stream);
    await heard(context, 40);
    expect(Math.abs(render(context).sound[35 * RATE]! - (START + 35 * RATE))).toBeLessThan(1);
    expect(web.wholes()).toBe(0);
  });

  for (const [name, how] of [
    ['ranges keep failing', 'fail'],
    ['the server answers a later range with the whole file', 'whole'],
  ] as const)
    it(`goes on from the whole file when ${name}`, async () => {
      const { web, stream, context } = await opened(LONG());
      web.state.answer = ({ from }) => (from ? how : undefined);
      await play(context, stream);
      await heard(context, 60);
      expect(Math.abs(render(context).sound[50 * RATE]! - (START + 50 * RATE))).toBeLessThan(1);
      expect(web.wholes()).toBe(how === 'fail' ? 1 : 0);
    });

  it('plays again when the network comes back after everything failed', async () => {
    const { web, stream, context } = await opened(LONG());
    let down = true;
    web.state.answer = () => (down ? 'fail' : undefined);
    await play(context, stream);
    await heard(context, 40);
    down = false;
    await heard(context, 80);
    expect(Math.max(...context.sources.map((source) => source.starts[0]![0]))).toBeGreaterThan(60);
  });

  it('decodes the whole file when it turns out not to be cut', async () => {
    const file = LONG();
    new Uint8Array(file).fill(0, 600 * FRAME_BYTES, 601 * FRAME_BYTES);
    const { web, stream, context } = await opened(file);
    const decode = context.decodeAudioData.bind(context);
    let whole = 0;
    context.decodeAudioData = async (bytes) => {
      if (bytes!.byteLength !== file.byteLength) return decode(bytes);
      whole += 1;
      return decode(bytes!.slice(30 + FRAME_BYTES, 30 + 200 * FRAME_BYTES));
    };
    await play(context, stream);
    await heard(context, 40);
    expect(whole).toBe(1);
    expect(web.wholes()).toBe(1);
    expect(context.sources.length).toBeGreaterThan(3);
  });

  it('cancels its request when the music stops, and asks no more', async () => {
    const { web, stream, context } = await opened(LONG());
    web.state.answer = ({ from }) => (from ? 'hang' : undefined);
    const voice = await play(context, stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(web.asked).toHaveLength(2);
    voice.stop();
    expect(web.asked[1]!.signal.aborted).toBe(true);
    await heard(context, 60);
    expect(web.asked).toHaveLength(2);
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('what is fetched whole', () => {
  it('takes the whole file that answers the first range', async () => {
    const file = LONG();
    const web = server(file);
    web.state.answer = () => 'whole';
    expect(((await openRanged(web.get)) as ArrayBuffer).byteLength).toBe(file.byteLength);
    expect(web.get).toHaveBeenCalledOnce();
  });

  for (const [name, file] of [
    ['has no frame count', mp3(seconds(300))],
    ['is short', mp3(seconds(20), { count: true })],
    ['is not an MP3', new TextEncoder().encode('OggS'.padEnd(200_000)).buffer],
  ] as const)
    it(`leaves a file that ${name} to a whole fetch`, async () => {
      expect(await openRanged(server(file as ArrayBuffer).get)).toBeNull();
    });

  it('leaves a file with a broken frame in its first range to a whole fetch', async () => {
    const file = LONG();
    new Uint8Array(file).fill(0, 20 * FRAME_BYTES, 21 * FRAME_BYTES);
    expect(await openRanged(server(file).get)).toBeNull();
  });

  it('leaves a file whose first range fails to a whole fetch', async () => {
    const web = server(LONG());
    web.state.answer = () => 'fail';
    expect(await openRanged(web.get)).toBeNull();
  });
});
