import { expect, it, vi } from 'vitest';
import {
  catalogueTaxonomyThumbnails,
  categoryTaxonomyThumbnail,
  globalTaxonomyThumbnail,
  thumbnailTaxonomyPath,
} from './taxonomy-thumbnails';

it('requests catalogue thumbnails from the configured API origin', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://127.0.0.1:9998');
  vi.resetModules();
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ version: 1, thumbnails: {} }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const { catalogueTaxonomyThumbnails: loadThumbnails } = await import('./taxonomy-thumbnails');
    await loadThumbnails(new AbortController().signal);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:9998/api/catalog/taxonomy/thumbnails',
      expect.objectContaining({ credentials: 'include' }),
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('aborts a stalled catalogue thumbnail request so sample art can load', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ),
  );
  try {
    const request = catalogueTaxonomyThumbnails(new AbortController().signal);
    const result = expect(request).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    const parent = new AbortController();
    const cancelled = expect(catalogueTaxonomyThumbnails(parent.signal)).rejects.toThrow('aborted');
    parent.abort();
    await cancelled;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

const base = '/api/v1/games/game/assets/taxonomy/thumbnails/';
const url = base + 'a'.repeat(64);
const url2x = base + 'b'.repeat(64);
const path = ['visual', 'pixel-art', 'smallscaleint'];
const tree = (thumbnail: { url: string; url2x: string }, scope = 'allowed') => ({
  version: 1,
  scope,
  nodes: [
    {
      id: 'visual',
      children: [
        { id: 'hd', children: [{ id: 'smallscaleint', thumbnail: { url: base + 'c'.repeat(64), url2x } }] },
        { id: 'pixel-art', children: [{ id: 'smallscaleint', thumbnail }] },
      ],
    },
    {
      id: 'audio',
      children: [
        {
          id: 'voice',
          thumbnail,
          children: [{ id: 'dialogue', thumbnail, children: [{ id: 'voice-pack', thumbnail }] }],
        },
      ],
    },
  ],
});

it('finds catalogue covers for overview, family and pack paths without accepting other origins', () => {
  const prefix = '/api/catalog/taxonomy/thumbnails/';
  const first = prefix + 'd'.repeat(64);
  const second = prefix + 'e'.repeat(64);
  const data = {
    version: 1,
    thumbnails: {
      'not-json': { url: first, url2x: second },
      '["visual"]': { url: first, url2x: second },
      '["visual","low-poly","unknown","monsters","goblin"]': { url: first, url2x: second },
      '["visual","pixel-art","goblin"]': { url: 'https://other.invalid/x', url2x: second },
    },
  };
  expect(globalTaxonomyThumbnail(data, ['visual'])).toEqual({ src: first, src2x: second, mode: 'cover' });
  expect(globalTaxonomyThumbnail(data, ['visual', 'lowpoly', 'goblin'])).toEqual({
    src: first,
    src2x: second,
    mode: 'cover',
  });
  expect(globalTaxonomyThumbnail(data, ['visual', 'lowpoly', 'goblin', 'monsters'])).toEqual({
    src: first,
    src2x: second,
    mode: 'cover',
  });
  expect(globalTaxonomyThumbnail(data, ['visual', 'lowpoly', 'goblin', 'characters'])).toBeUndefined();
  expect(globalTaxonomyThumbnail(data, ['visual', 'pixel', 'goblin'])).toBeUndefined();
});

it('translates only known legacy look positions and preserves complete descendant paths', () => {
  expect(thumbnailTaxonomyPath(['visual', 'pixel', 'smallscaleint', 'characters'])).toEqual([...path, 'characters']);
  expect(thumbnailTaxonomyPath(['visual', 'lowpoly', 'kenney'])).toEqual(['visual', 'low-poly', 'kenney']);
  expect(thumbnailTaxonomyPath(['visual', 'flat2d'])).toEqual(['visual', '2d']);
  expect(thumbnailTaxonomyPath(['audio', 'music', 'ambient', 'sound-pack'])).toEqual([
    'audio',
    'music',
    'ambient',
    'sound-pack',
  ]);
  expect(thumbnailTaxonomyPath(['audio', 'voice'])).toEqual(['audio', 'voice']);
  expect(thumbnailTaxonomyPath(['audio', 'voice', 'other', 'voice-pack'])).toEqual([
    'audio',
    'voice',
    'unknown',
    'voice-pack',
  ]);
  expect(thumbnailTaxonomyPath(['audio', 'voice', 'dialogue', 'voice-pack'])).toEqual([
    'audio',
    'voice',
    'dialogue',
    'voice-pack',
  ]);
  expect(thumbnailTaxonomyPath(['animation', 'pixel'])).toBeUndefined();
  expect(thumbnailTaxonomyPath(['visual', 'unknown-look'])).toBeUndefined();
});

it('reads only the exact node of the selected scope and game', () => {
  const data = tree({ url, url2x });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', path)).toEqual({ src: url, src2x: url2x, mode: 'cover' });
  expect(categoryTaxonomyThumbnail(data, 'game', 'all', path)).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'other-game', 'allowed', path)).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['smallscaleint'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['visual', 'pixel-art', 'missing'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'dialogue'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'unknown', 'voice-pack'])).toEqual({
    src: url,
    src2x: url2x,
    mode: 'cover',
  });
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'missing'])).toBeUndefined();
  expect(categoryTaxonomyThumbnail(data, 'game', 'allowed', ['audio', 'voice', 'unknown', 'missing'])).toBeUndefined();
});

it.each([
  `https://other.invalid${url}`,
  `//other.invalid${url}`,
  `${url}?signed=123`,
  `${base}../${'a'.repeat(64)}`,
  `${base}short`,
])('refuses noncanonical primary thumbnail URL %s', (invalid) => {
  expect(categoryTaxonomyThumbnail(tree({ url: invalid, url2x }), 'game', 'allowed', path)).toBeUndefined();
});

it.each([url, 'https://other.invalid/tile', url2x.replace('/game/', '/other-game/')])(
  'uses the validated base image when density URL %s is unusable',
  (invalid) => {
    expect(categoryTaxonomyThumbnail(tree({ url, url2x: invalid }), 'game', 'allowed', path)).toEqual({
      src: url,
      src2x: undefined,
      mode: 'cover',
    });
  },
);
