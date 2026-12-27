import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../test/audio-mock';

type Sound = typeof import('./index');

// lib/sound keeps one context per module instance: load a fresh copy for each test.
async function loadSound(): Promise<{ sound: Sound; ctx: FakeAudioContext }> {
  vi.resetModules();
  const sound = await import('./index');
  return { sound, ctx: FakeAudioContext.last! };
}

const audioResponse = () => new Response(new ArrayBuffer(8), { headers: { 'content-type': 'audio/mpeg' } });
const fetchMock = vi.fn(async (input: string) => {
  void input;
  return audioResponse();
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  (navigator as unknown as { audioSession: { type: string } }).audioSession = { type: 'auto' };
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => audioResponse());
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const loadApp = async () => (await import('../title-start')).markAppLoaded();

describe('music prefetch', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('fetches no music before it is wanted when the app opens on the games list', async () => {
    window.history.replaceState(null, '', '/all');
    const { sound } = await loadSound();
    await flush();

    // A cold phone opening the list must spend its bandwidth on the cards' art, not 5 MB of tracks.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await sound.titleReady).toBeNull();

    sound.unlock();
    sound.set('menu', 0);
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/art/music/camelot.mp3']);
  });

  it('prefetches both tracks on the title screen, one by one, once the app has loaded', async () => {
    await loadSound();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    await loadApp();
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        '/art/music/underground.mp3',
        '/art/music/camelot.mp3',
      ]),
    );
  });
});

describe('unlock', () => {
  it('keeps playing on the iPhone silent switch and resumes the suspended context', async () => {
    const { sound, ctx } = await loadSound();

    sound.unlock();

    expect((navigator as unknown as { audioSession: { type: string } }).audioSession.type).toBe('playback');
    expect(ctx.resume).toHaveBeenCalledOnce();
  });

  it('leaves an open microphone recording when the creator taps during voice', async () => {
    await loadSound();
    const session = (navigator as unknown as { audioSession: { type: string } }).audioSession;
    session.type = 'play-and-record';

    window.dispatchEvent(new Event('pointerup'));

    // Safari stops capture under 'playback': releasing the hold-to-dictate button would end the dictation (#1325).
    expect(session.type).toBe('play-and-record');
  });

  it('runs on the first tap release, the event iOS accepts', async () => {
    const { ctx } = await loadSound();

    window.dispatchEvent(new Event('pointerup'));

    expect(ctx.resume).toHaveBeenCalledOnce();
  });

  it('does not resume a hidden tab', async () => {
    const { sound, ctx } = await loadSound();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    sound.unlock();

    expect(ctx.resume).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('ext', () => {
  it('plays nothing before the context is unlocked', async () => {
    const { sound, ctx } = await loadSound();
    fetchMock.mockClear();

    sound.ext('/town/models/sounds/tick.mp3', 0.5, 1);
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.sources.filter((s) => s.start.mock.calls.length > 0)).toHaveLength(0);
  });

  it('plays the effect on the host context at the posted rate once unlocked', async () => {
    const { sound, ctx } = await loadSound();
    sound.unlock();
    await flush();
    const before = ctx.sources.length;

    sound.ext('/town/models/sounds/tick.mp3', 0.5, 1.25);
    await flush();
    await flush();

    expect(fetchMock).toHaveBeenCalledWith('/town/models/sounds/tick.mp3');
    const played = ctx.sources.slice(before);
    expect(played).toHaveLength(1);
    expect(played[0]!.playbackRate.value).toBe(1.25);
    expect(played[0]!.start).toHaveBeenCalled();
  });

  it('stops town sources and ignores loads that finish after the town leaves', async () => {
    const { sound, ctx } = await loadSound();
    sound.unlock();
    await flush();
    const before = ctx.sources.length;
    sound.extLoop('/town/models/sounds/fire.mp3', 0.4);
    sound.ext('/town/models/sounds/tick.mp3', 0.5, 1);
    await flush();
    await flush();
    const playing = ctx.sources.slice(before).filter((source) => source.start.mock.calls.length > 0);
    sound.extLoop('/town/models/sounds/late.mp3', 0.4);
    sound.extSilence();
    await flush();
    await flush();
    expect(playing.every((source) => source.stop.mock.calls.length === 1)).toBe(true);
    expect(ctx.sources.slice(before).filter((source) => source.start.mock.calls.length > 0)).toHaveLength(2);
  });

  it('silences every town loop when the town goes away', async () => {
    const { sound, ctx } = await loadSound();
    sound.unlock();
    await flush();
    const before = ctx.gains.length;

    sound.extLoop('/town/models/sounds/fire.mp3', 0.4);
    sound.extLoop('/town/models/sounds/wind.mp3', 0.7);
    const loops = ctx.gains.slice(before);
    expect(loops.map((g) => g.gain.value)).toEqual([0.4, 0.7]);

    sound.extSilence();

    expect(loops.map((g) => g.gain.value)).toEqual([0, 0]);
  });
});

describe('music fallback', () => {
  it('keeps the title playing until the menu track is ready', async () => {
    let release!: (response: Response) => void;
    fetchMock.mockImplementation(async (url) =>
      url.includes('camelot')
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : audioResponse(),
    );
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('title', 0);
    await flush();
    const title = ctx.sources.at(-1)!;
    const before = ctx.sources.length;
    const titleGain = ctx.gains.at(-1)!;
    titleGain.gain.setTargetAtTime.mockClear();
    sound.set('off', 0);
    sound.set('menu', 0);
    await flush();
    expect(title.stop).not.toHaveBeenCalled();
    expect(titleGain.gain.setTargetAtTime).not.toHaveBeenCalledWith(0, expect.anything(), expect.anything());
    expect(ctx.sources).toHaveLength(before);
    release(audioResponse());
    await flush();
    expect(ctx.sources).toHaveLength(before + 1);
    expect(ctx.sources.at(-1)!.loopStart).toBe(sound.MUSIC.menu.loop[0]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(title.stop).toHaveBeenCalledOnce();
  });

  it('stops the title track when leaving while audio is suspended', async () => {
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('title', 0);
    await flush();
    await flush();
    const title = ctx.sources.at(-1)!;
    await ctx.suspend();
    sound.set('off', 0);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(title.stop).toHaveBeenCalledOnce();
  });

  it('treats the SPA HTML fallback as a missing track without trying to decode it', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock
      .mockResolvedValueOnce(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(audioResponse());
    const { sound, ctx } = await loadSound();
    await loadApp();
    await sound.titleReady;

    sound.unlock();
    sound.set('title', 0);
    await flush();
    await flush();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/art/music/underground.mp3',
      '/art/music/camelot.mp3',
      '/art/music/space-cadet.mp3',
    ]);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(2);
    expect(info).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith('sound: licensed music unavailable; using built-in fallback');
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps the normal warning when the built-in fallback is also unavailable', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock.mockResolvedValue(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    const { sound, ctx } = await loadSound();
    await loadApp();
    await sound.titleReady;

    sound.unlock();
    sound.set('title', 0);
    await flush();
    await flush();

    expect(ctx.decodeAudioData).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('sound', 'music/space-cadet', expect.any(Error));
  });
});

describe('mute and volume', () => {
  it('notifies listeners when the volume changes without a mute change', async () => {
    const { sound } = await loadSound();
    const listener = vi.fn();
    const unsubscribe = sound.onChange(listener);
    sound.setVolume(0.25);
    expect(listener).toHaveBeenCalled();
    expect(sound.getVolume()).toBe(0.25);
    unsubscribe();
  });

  it('persists mute and unmutes when the volume is raised from silence', async () => {
    const { sound } = await loadSound();

    sound.setMuted(true);
    expect(sound.status()).toBe('off');
    expect(localStorage.getItem('ogm.sound')).toBe('off');

    sound.setVolume(0.4);

    expect(sound.status()).not.toBe('off');
    expect(localStorage.getItem('ogm.volume')).toBe('0.4');
  });

  it('starts muted after a reload when the player muted it', async () => {
    localStorage.setItem('ogm.sound', 'off');
    const { sound } = await loadSound();

    expect(sound.status()).toBe('off');
  });
});

// #1668: a game's loading screen plays music at once (the title tap already unlocked audio). A game can name its own
// track; without one, or when its track will not load, the title music plays rather than silence.
describe('loading music', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it("plays the game's own loading track from its URL", async () => {
    window.history.replaceState(null, '', '/g/cellar');
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('loading', 0, 'https://games.example.test/g/cellar/b1/media/cellar.mp3');
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://games.example.test/g/cellar/b1/media/cellar.mp3',
    ]);
    expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
  });

  it('plays a loading track served through the app media proxy', async () => {
    window.history.replaceState(null, '', '/g/cellar');
    const { sound, ctx } = await loadSound();
    const path = '/api/v1/artifacts/media/d/cellar/b1/media/cellar.mp3';
    sound.unlock();
    sound.set('loading', 0, path);
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([path]);
    expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
  });

  it('plays the title music, loop points and all, for a game without its own track', async () => {
    window.history.replaceState(null, '', '/g/blobs');
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('loading', 0);
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/art/music/underground.mp3']);
    expect(ctx.sources.at(-1)!.loopStart).toBe(sound.MUSIC.title.loop[0]);
  });

  /* #4416: the track plays while the game loads; fetched whole, it would take a slow line from the game. */
  it('fetches a long loading track in ranges, only its start before it plays', async () => {
    window.history.replaceState(null, '', '/g/cellar');
    const frames = Math.ceil((300 * 48_000) / 1152);
    const file = new Uint8Array((frames + 1) * 384);
    for (let at = 0; at < file.length; at += 384) file.set([0xff, 0xfb, 0x94, 0x00], at); // 128 kbps, 48 kHz
    file.set(new TextEncoder().encode('Info'), 36);
    file[43] = 1; // the tag names the frame count
    new DataView(file.buffer).setUint32(44, frames);
    const ranges: string[] = [];
    fetchMock.mockImplementation(async (url, init?: RequestInit) => {
      const range = new Headers(init?.headers).get('range');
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
    window.history.replaceState(null, '', '/g/cellar');
    const url = 'https://games.example.test/card/cellar.mp3';
    for (const refuse of [false, true]) {
      fetchMock.mockReset();
      fetchMock.mockImplementation(async (_url, init?: RequestInit) => {
        if (!new Headers(init?.headers).get('range')) return audioResponse();
        if (refuse) throw new TypeError('Failed to fetch');
        return new Response(new ArrayBuffer(8), { status: 206, headers: { 'content-type': 'audio/mpeg' } });
      });
      const { sound, ctx } = await loadSound();
      sound.unlock();
      sound.set('loading', 0, url);
      await flush();
      await flush();
      expect(fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get('range'))).toEqual([
        'bytes=0-131071',
        null,
      ]);
      expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
    }
  });

  it('still fetches a sound effect named by its URL whole, from that URL', async () => {
    vi.resetModules();
    const { load } = await import('./music');
    await load('sfx', 'https://app.example.test/forge/strike.mp3');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://app.example.test/forge/strike.mp3']);
  });

  it("falls back to the title music when the game's track will not load", async () => {
    window.history.replaceState(null, '', '/g/cellar');
    fetchMock.mockImplementation(async (url) =>
      url.startsWith('https://') ? new Response('missing', { status: 404 }) : audioResponse(),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('loading', 0, 'https://games.example.test/g/cellar/b1/media/cellar.mp3');
    await flush();
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/art/music/underground.mp3');
    expect(ctx.sources.at(-1)!.start).toHaveBeenCalled();
  });
});

describe('music under a track someone plays', () => {
  it('waits until the page plays nothing else, also when the track closes with its list', async () => {
    await loadSound();
    const { soundtrack } = await import('./music');
    const level = () => vi.mocked(soundtrack.gain.setTargetAtTime).mock.lastCall;
    const [row, sheet] = [document.createElement('audio'), document.createElement('audio')];
    document.body.append(row, sheet);
    const paused = new Map([row, sheet].map((element) => [element, true]));
    for (const element of paused.keys())
      vi.spyOn(element, 'paused', 'get').mockImplementation(() => paused.get(element)!);
    const now = (element: HTMLAudioElement, event: 'play' | 'pause') => {
      paused.set(element, event === 'pause');
      element.dispatchEvent(new Event(event));
    };

    expect(level()).toBeUndefined();
    now(row, 'play');
    expect(level()![0]).toBe(0);
    now(sheet, 'play');
    now(row, 'pause');
    expect(level()![0]).toBe(0);
    sheet.remove();
    now(sheet, 'pause');
    expect(level()![0]).toBe(1);
    row.remove();
  });
});

describe('editor music', () => {
  it('keeps the menu track until the editor track is ready', async () => {
    window.history.replaceState(null, '', '/all');
    localStorage.setItem('ogm.editorMusic', '0');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let release!: (response: Response) => void;
    fetchMock.mockImplementation(async (url) =>
      url.includes('editor-quasar')
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : audioResponse(),
    );
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('menu', 0);
    await flush();
    const menu = ctx.sources.at(-1)!;
    const before = ctx.sources.length;
    sound.set('off', 0);
    sound.set('editor', 0);
    await flush();
    expect(menu.stop).not.toHaveBeenCalled();
    expect(ctx.sources).toHaveLength(before);
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/art/music/underground.mp3');
    release(audioResponse());
    await flush();
    expect(ctx.sources).toHaveLength(before + 1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(menu.stop).toHaveBeenCalledOnce();
    window.history.replaceState(null, '', '/');
  });

  it('selects a different track on each editor session and preserves it on resume', async () => {
    window.history.replaceState(null, '', '/all');
    localStorage.setItem('ogm.editorMusic', '0');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { sound, ctx } = await loadSound();
    sound.unlock();
    sound.set('menu', 0);
    await flush();
    sound.set('off', 0);
    sound.set('editor', 0);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('/art/music/editor-quasar.mp3');
    expect(ctx.sources.at(-1)!.loopStart).toBe(114.95);
    expect(ctx.sources.at(-1)!.loopEnd).toBe(216.99);
    expect(localStorage.getItem('ogm.editorMusic')).toBe('1');
    await ctx.suspend();
    sound.unlock();
    await flush();
    expect(localStorage.getItem('ogm.editorMusic')).toBe('1');
    sound.set('off', 0);
    sound.set('editor', 0);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('/art/music/editor-weightlessness.mp3');
    expect(ctx.gains.at(-1)!.gain.setTargetAtTime).toHaveBeenCalledWith(1.778, expect.anything(), expect.anything());
    expect(localStorage.getItem('ogm.editorMusic')).toBe('2');
    // Returning to a previous choice reloads it instead of retaining every decoded track.
    localStorage.setItem('ogm.editorMusic', '0');
    sound.set('off', 0);
    const music = await import('./music');
    await music.load('music', 'editor-weightlessness');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/art/music/editor-weightlessness.mp3')).toHaveLength(2);
    sound.set('editor', 0);
    await flush();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/art/music/editor-quasar.mp3')).toHaveLength(2);
    window.history.replaceState(null, '', '/');
  });
});
