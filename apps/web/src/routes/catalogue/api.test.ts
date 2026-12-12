import { afterEach, describe, expect, it, vi } from 'vitest';
import { cataloguePage, previewUrl, type Asset } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('catalogue API', () => {
  it('sends the search, facets and cursor to the shared index without hiding restricted assets', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ assets: [], facets: {}, nextCursor: null }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    await cataloguePage(
      { q: 'sword attack', kind: 'animation', style: 'low poly', pack: 'test', license: 'CC0-1.0', rights: 'cc0' },
      'next+page',
    );
    const url = new URL(fetch.mock.calls[0]![0] as string, 'http://localhost');
    expect(url.pathname).toBe('/api/catalog/assets');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      use: 'all',
      limit: '48',
      q: 'sword attack',
      kind: 'animation',
      style: 'low poly',
      pack: 'test',
      license: 'CC0-1.0',
      rights: 'cc0',
      cursor: 'next+page',
    });
  });
  it('serves only API-issued preview paths', () => {
    expect(previewUrl({ previews: { thumb: '/api/catalog/assets/a/media/thumb' } } as Asset)).toBe(
      '/api/catalog/assets/a/media/thumb',
    );
    expect(previewUrl({ previews: { thumb: 'https://example.com/a' } } as Asset)).toBeUndefined();
  });

  it('uses the protected tile for a model with an intake render', () => {
    const model = { id: 't1:goblin/body', kind: 'model' };
    expect(previewUrl({ ...model, previews: { sheet: '/api/catalog/assets/t1%3Agoblin%2Fbody/media/sheet' } })).toBe(
      '/api/catalog/assets/t1%3Agoblin%2Fbody/media/tile',
    );
    expect(previewUrl({ ...model, previews: {} })).toBeUndefined();
  });
});
