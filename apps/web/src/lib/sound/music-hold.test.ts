import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../test/audio-mock';

/* While a game loads, the app's own music does not take its bandwidth (#4516). */
type Sound = typeof import('./index');

async function loadSound(): Promise<{ sound: Sound; ctx: FakeAudioContext }> {
  vi.resetModules();
  const sound = await import('./index');
  return { sound, ctx: FakeAudioContext.last! };
}

const audioResponse = () => new Response(new ArrayBuffer(8), { headers: { 'content-type': 'audio/mpeg' } });
/* A slow line: a download ends only when it is let through, or is cut. */
const pending = new Map<string, { signal?: AbortSignal | null; finish(): void }>();
const fetchMock = vi.fn(
  (input: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      pending.set(input, { signal: init?.signal, finish: () => resolve(audioResponse()) });
    }),
);
const urls = () => fetchMock.mock.calls.map(([url]) => url);
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  pending.clear();
  vi.stubGlobal('fetch', fetchMock);
  (navigator as unknown as { audioSession: { type: string } }).audioSession = { type: 'auto' };
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockClear();
  window.history.replaceState(null, '', '/');
});

it('cuts the title music download when a game opens, and starts it again after the game first shows', async () => {
  const { sound } = await loadSound();
  await (await import('../title-start')).markAppLoaded();
  await vi.waitFor(() => expect(urls()).toEqual(['/art/music/underground.mp3']));
  const download = pending.get('/art/music/underground.mp3')!;

  const release = sound.holdAppMusic();
  expect(download.signal?.aborted).toBe(true);
  await flush();
  expect(urls()).toEqual(['/art/music/underground.mp3']);

  release();
  await vi.waitFor(() => expect(urls()).toEqual(['/art/music/underground.mp3', '/art/music/underground.mp3']));
});

it('fetches no app music for the loading screen while the game loads, only the game’s own track', async () => {
  window.history.replaceState(null, '', '/g/cellar');
  const { sound } = await loadSound();
  sound.unlock();
  const release = sound.holdAppMusic();
  sound.set('loading', 0);
  await flush();
  expect(urls()).toEqual([]);

  const track = '/api/v1/artifacts/media/d/cellar/b1/media/cellar.mp3';
  sound.set('loading', 0, track);
  await flush();
  expect(urls()).toEqual([track]);
  release();
});

it('plays the menu music again once the player leaves the game', async () => {
  window.history.replaceState(null, '', '/g/cellar');
  const { sound, ctx } = await loadSound();
  sound.unlock();
  const release = sound.holdAppMusic();
  sound.set('loading', 0);
  await flush();
  release();
  sound.set('menu', 0);
  await vi.waitFor(() => expect(urls()).toContain('/art/music/camelot.mp3'));
  pending.get('/art/music/camelot.mp3')!.finish();
  await vi.waitFor(() => expect(ctx.sources.at(-1)?.start).toHaveBeenCalled());
});

it('plays title music that had already arrived, while the game loads', async () => {
  window.history.replaceState(null, '', '/g/cellar');
  const { sound, ctx } = await loadSound();
  sound.unlock();
  sound.set('title', 0);
  await vi.waitFor(() => expect(urls()).toEqual(['/art/music/underground.mp3']));
  pending.get('/art/music/underground.mp3')!.finish();
  await vi.waitFor(() => expect(ctx.sources.length).toBe(1));
  sound.set('off', 0);
  await flush();
  const release = sound.holdAppMusic();
  sound.set('loading', 0);
  await vi.waitFor(() => expect(ctx.sources.length).toBe(2));
  expect(urls()).toEqual(['/art/music/underground.mp3']);
  release();
});

it('starts no title music for a loading screen that is already over', async () => {
  window.history.replaceState(null, '', '/g/cellar');
  const { sound } = await loadSound();
  sound.unlock();
  const release = sound.holdAppMusic();
  sound.set('loading', 0);
  await flush();
  release();
  await flush();
  expect(urls()).toEqual([]);
});
