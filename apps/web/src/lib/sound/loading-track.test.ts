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
const TRACK = 'https://games.example.test/g/cellar/b1/media/cellar.mp3';

/** 300 s of 128 kbps, 48 kHz frames after an Info tag, behind an ID3 tag of `tagBytes` when given. */
function mp3File({ tagBytes = 0, count = true } = {}): Uint8Array {
  const frames = Math.ceil((300 * 48_000) / 1152);
  const tag = new Uint8Array(tagBytes ? tagBytes + 10 : 0);
  if (tagBytes) {
    tag.set([0x49, 0x44, 0x33, 4, 0]);
    tag.set(
      [0, 1, 2, 3].map((i) => (tagBytes >> (7 * (3 - i))) & 0x7f),
      6,
    );
  }
  const file = new Uint8Array(tag.length + (frames + 1) * 384);
  file.set(tag);
  for (let at = tag.length; at < file.length; at += 384) file.set([0xff, 0xfb, 0x94, 0x00], at);
  file.set(new TextEncoder().encode('Info'), tag.length + 36);
  if (count) {
    file[tag.length + 43] = 1; // the tag names the frame count
    new DataView(file.buffer).setUint32(tag.length + 44, frames);
  }
  return file;
}

/** Answers every range of the file with a 206; a request without one gets a small whole file. */
function serveRanges(file: Uint8Array): void {
  fetchMock.mockImplementation(async (_url, init) => {
    const range = rangeOf(init);
    if (!range) return audioResponse();
    const [from, to] = range.slice(6).split('-').map(Number) as [number, number];
    return new Response(file.slice(from, to + 1), {
      status: 206,
      headers: { 'content-type': 'audio/mpeg', 'content-range': `bytes ${from}-${to}/${file.length}` },
    });
  });
}

async function playLoading(url = TRACK) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { sound, ctx } = await loadSound();
  sound.unlock();
  sound.set('loading', 0, url);
  await flush();
  await flush();
  // The requests for the game's track: the title music may follow it.
  const track = fetchMock.mock.calls.filter(([asked]) => asked.startsWith('https://'));
  return { ctx, asked: track.map(([, init]) => rangeOf(init)) };
}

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
    const file = mp3File();
    serveRanges(file);
    const { asked } = await playLoading();
    expect(asked[0]).toBe('bytes=0-131071');
    const fetched = asked.reduce((sum, range) => {
      const [from, to] = range!.slice(6).split('-').map(Number) as [number, number];
      return sum + to + 1 - from;
    }, 0);
    expect(fetched).toBeLessThan(file.length / 10);
    // A sound effect named by its URL is still fetched whole, from that URL.
    const { load } = await import('./music');
    await load('sfx', 'https://app.example.test/forge/strike.mp3');
    expect(fetchMock.mock.lastCall?.[0]).toBe('https://app.example.test/forge/strike.mp3');
    expect(rangeOf(fetchMock.mock.lastCall?.[1])).toBeNull();
  });

  it('plays the title music when the first piece of the track cannot be prepared', async () => {
    serveRanges(mp3File());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sound, ctx } = await loadSound();
    ctx.decodeAudioData.mockRejectedValueOnce(new Error('the first piece cannot be read'));
    sound.unlock();
    sound.set('loading', 0, TRACK);
    for (let i = 0; i < 4; i += 1) await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/art/music/underground.mp3');
    expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
  });

  it('reads past a long ID3 tag to the first frames', async () => {
    serveRanges(mp3File({ tagBytes: 200_000 }));
    const { asked } = await playLoading();
    expect(asked.slice(0, 2)).toEqual(['bytes=0-131071', `bytes=131072-${200_010 + 131_071}`]);
    expect(asked).not.toContain(null);
  });

  it('fetches a track it cannot cut whole', async () => {
    serveRanges(mp3File({ count: false }));
    expect((await playLoading()).asked).toEqual(['bytes=0-131071', null]);
  });

  it('fetches the track whole when another origin hides its length, or refuses the range', async () => {
    for (const refuse of [false, true]) {
      fetchMock.mockReset();
      fetchMock.mockImplementation(async (_url, init) => {
        if (!rangeOf(init)) return audioResponse();
        if (refuse) throw new TypeError('Failed to fetch');
        return new Response(new ArrayBuffer(8), { status: 206, headers: { 'content-type': 'audio/mpeg' } });
      });
      const { ctx, asked } = await playLoading('https://games.example.test/card/cellar.mp3');
      expect(asked).toEqual(['bytes=0-131071', null]);
      expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
    }
  });
});

describe('the app music read as it plays (#4524)', () => {
  // NUC's condition for the edge Worker: with its daily requests used up, only the music is missing.
  it('stays quiet when the edge refuses the app music: no music, one try each, no retries', async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).startsWith('/art/music/')
        ? new Response('error code: 1027', { status: 429, headers: { 'content-type': 'text/plain' } })
        : audioResponse(),
    );
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.history.replaceState(null, '', '/');
    const { sound, ctx } = await loadSound();
    sound.unlock();
    const quiet = ctx.sources.filter((source) => source.start.mock.calls.length).length;
    sound.set('title', 0);
    for (let i = 0; i < 8; i += 1) await flush();
    await new Promise((r) => setTimeout(r, 50));
    const asked = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/art/music/'));
    expect(asked).toEqual(['/art/music/underground.mp3', '/art/music/space-cadet.mp3']);
    expect(ctx.sources.filter((source) => source.start.mock.calls.length).length).toBe(quiet);
    expect(info.mock.calls.length + warn.mock.calls.length).toBeLessThanOrEqual(2);
    sound.set('title', 0);
    for (let i = 0; i < 4; i += 1) await flush();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/art/music/'))).toHaveLength(2);
  });

  it('starts the title music from its first piece, from the app itself', async () => {
    const file = mp3File();
    serveRanges(file);
    window.history.replaceState(null, '', '/g/blobs');
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('loading', 0);
    for (let i = 0; i < 4; i += 1) await flush();
    const title = fetchMock.mock.calls.filter(([url]) => url === '/art/music/underground.mp3');
    expect(title.map(([, init]) => rangeOf(init))[0]).toBe('bytes=0-131071');
    const fetched = title.reduce((sum, [, init]) => {
      const [from, to] = rangeOf(init)!.slice(6).split('-').map(Number) as [number, number];
      return sum + to + 1 - from;
    }, 0);
    expect(fetched).toBeLessThan(file.length / 10);
    expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
  });
});
