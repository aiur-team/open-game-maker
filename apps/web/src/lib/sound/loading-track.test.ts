import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../test/audio-mock';

// #4416: a game's loading track plays while the game loads; fetched whole, it would take a slow line from the game.
async function loadSound() {
  vi.resetModules();
  const sound = await import('./index');
  return { sound, ctx: FakeAudioContext.last! };
}

const audioResponse = () => new Response(new ArrayBuffer(8), { headers: { 'content-type': 'audio/mpeg' } });
const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
  void input;
  void init;
  return audioResponse();
});
const rangeOf = (init?: RequestInit) => new Headers(init?.headers).get('range');
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  (navigator as unknown as { audioSession: { type: string } }).audioSession = { type: 'auto' };
  window.history.replaceState(null, '', '/g/cellar');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => audioResponse());
});

describe('a loading track read as it plays', () => {
  it('fetches a long track in ranges, only its start before it plays', async () => {
    const frames = Math.ceil((300 * 48_000) / 1152);
    const file = new Uint8Array((frames + 1) * 384);
    for (let at = 0; at < file.length; at += 384) file.set([0xff, 0xfb, 0x94, 0x00], at); // 128 kbps, 48 kHz
    file.set(new TextEncoder().encode('Info'), 36);
    file[43] = 1; // the tag names the frame count
    new DataView(file.buffer).setUint32(44, frames);
    const ranges: string[] = [];
    fetchMock.mockImplementation(async (url, init) => {
      const range = rangeOf(init);
      if (!url.startsWith('https://') || !range) return audioResponse();
      ranges.push(range);
      const [from, to] = range.slice(6).split('-').map(Number) as [number, number];
      return new Response(file.slice(from, to + 1), {
        status: 206,
        headers: { 'content-type': 'audio/mpeg', 'content-range': `bytes ${from}-${to}/${file.length}` },
      });
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sound } = await loadSound();
    sound.unlock();
    sound.set('loading', 0, 'https://games.example.test/g/cellar/b1/media/cellar.mp3');
    await flush();
    await flush();
    expect(ranges[0]).toBe('bytes=0-131071');
    const fetched = ranges.reduce((sum, range) => {
      const [from, to] = range.slice(6).split('-').map(Number) as [number, number];
      return sum + to + 1 - from;
    }, 0);
    expect(fetched).toBeLessThan(file.length / 10);
  });

  it('fetches the track whole when another origin hides its length, or refuses the range', async () => {
    for (const refuse of [false, true]) {
      fetchMock.mockReset();
      fetchMock.mockImplementation(async (_url, init) => {
        if (!rangeOf(init)) return audioResponse();
        if (refuse) throw new TypeError('Failed to fetch');
        return new Response(new ArrayBuffer(8), { status: 206, headers: { 'content-type': 'audio/mpeg' } });
      });
      const { sound, ctx } = await loadSound();
      sound.unlock();
      sound.set('loading', 0, 'https://games.example.test/card/cellar.mp3');
      await flush();
      await flush();
      expect(fetchMock.mock.calls.map(([, init]) => rangeOf(init))).toEqual(['bytes=0-131071', null]);
      expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
    }
  });

  it('reads past a long ID3 tag to the first frames, and fetches a track it cannot cut whole', async () => {
    for (const [tagBytes, count] of [
      [200_000, true],
      [0, false],
    ] as const) {
      const frames = Math.ceil((300 * 48_000) / 1152);
      const tag = new Uint8Array(tagBytes ? tagBytes + 10 : 0);
      if (tagBytes) {
        tag.set([0x49, 0x44, 0x33, 4, 0]);
        tag.set(
          [6, 7, 8, 9].map((_, i) => (tagBytes >> (7 * (3 - i))) & 0x7f),
          6,
        );
      }
      const file = new Uint8Array(tag.length + (frames + 1) * 384);
      file.set(tag);
      for (let at = tag.length; at < file.length; at += 384) file.set([0xff, 0xfb, 0x94, 0x00], at);
      file.set(new TextEncoder().encode('Info'), tag.length + 36);
      if (count) {
        file[tag.length + 43] = 1;
        new DataView(file.buffer).setUint32(tag.length + 44, frames);
      }
      fetchMock.mockReset();
      fetchMock.mockImplementation(async (_url, init) => {
        const range = rangeOf(init);
        if (!range) return audioResponse();
        const [from, to] = range.slice(6).split('-').map(Number) as [number, number];
        return new Response(file.slice(from, to + 1), {
          status: 206,
          headers: { 'content-type': 'audio/mpeg', 'content-range': `bytes ${from}-${to}/${file.length}` },
        });
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { sound } = await loadSound();
      sound.unlock();
      sound.set('loading', 0, 'https://games.example.test/g/cellar/b1/media/cellar.mp3');
      await flush();
      await flush();
      const asked = fetchMock.mock.calls.map(([, init]) => rangeOf(init));
      if (count) expect(asked.slice(0, 2)).toEqual(['bytes=0-131071', `bytes=131072-${tag.length + 131_071}`]);
      else expect(asked).toEqual(['bytes=0-131071', null]);
    }
  });

  it('still fetches a sound effect named by its URL whole, from that URL', async () => {
    vi.resetModules();
    const { load } = await import('./music');
    await load('sfx', 'https://app.example.test/forge/strike.mp3');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://app.example.test/forge/strike.mp3']);
  });
});
