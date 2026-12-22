import { afterEach, expect, it, vi } from 'vitest';
import { fetchAdjustMatches, fetchAdjustPage, iterateAdjustAssets } from './adjust-catalog';

afterEach(() => vi.unstubAllGlobals());

it('unions packs matching the selected world alternatives and vibe', async () => {
  const fetcher = vi.fn().mockImplementation((url: string) => {
    const query = new URL(url, 'https://example.invalid').searchParams.get('q');
    return Promise.resolve(
      Response.json({
        assets: [],
        nextCursor: null,
        facets: {
          pack:
            query === 'Forest'
              ? { forest: 2, excluded: 1 }
              : query === 'Desert'
                ? { desert: 1 }
                : { forest: 1, desert: 1 },
        },
      }),
    );
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await fetchAdjustMatches('model', ['Forest', 'Desert'], ['Cozy'], false)).toEqual(['desert', 'forest']);
  expect(fetcher.mock.calls.map(([url]) => new URL(url, 'https://example.invalid').searchParams.get('q'))).toEqual([
    'Forest',
    'Desert',
    'Cozy',
  ]);
});

it('bounds concurrent facet lookups and requests only one asset per page', async () => {
  let active = 0;
  let maximum = 0;
  const fetcher = vi.fn(async (url: string) => {
    expect(new URL(url, 'https://example.invalid').searchParams.get('limit')).toBe('1');
    maximum = Math.max(maximum, ++active);
    await Promise.resolve();
    active--;
    return Response.json({ assets: [], nextCursor: null, facets: { pack: { pack: 1 } } });
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await fetchAdjustMatches('sprite', ['a', 'b', 'c'], ['x', 'y', 'z'], true)).toEqual(['pack']);
  expect(fetcher).toHaveBeenCalledTimes(18);
  expect(maximum).toBeGreaterThan(1);
  expect(maximum).toBeLessThanOrEqual(4);
});

it('requests a page scoped to the selected style and in-game rights', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ assets: [], facets: {}, nextCursor: null }));
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  await fetchAdjustPage(
    { kind: 'sprite', style: 'iso', pack: 'pack 1', query: 'forest', allowAiGenerated: false },
    'next',
    controller.signal,
  );
  const [url, options] = fetcher.mock.calls[0]!;
  const params = new URL(url, 'https://example.invalid').searchParams;
  expect(Object.fromEntries(params)).toEqual({
    use: 'in-game',
    kind: 'sprite',
    limit: '100',
    style: 'iso',
    pack: 'pack 1',
    q: 'forest',
    aiGenerated: 'false',
    cursor: 'next',
  });
  expect(options).toEqual({ credentials: 'include', signal: controller.signal });
});

it('surfaces a stale cursor so callers can restart the query', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 409 })));
  await expect(fetchAdjustPage({ kind: 'sprite', allowAiGenerated: true })).rejects.toMatchObject({ status: 409 });
});

it('visits every page and rejects a repeated cursor', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ assets: [{ id: 'one' }], nextCursor: 'a' }))
    .mockResolvedValueOnce(Response.json({ assets: [{ id: 'one' }, { id: 'two' }], nextCursor: null }));
  vi.stubGlobal('fetch', fetcher);
  const ids: string[] = [];
  for await (const asset of iterateAdjustAssets({ kind: 'sprite', allowAiGenerated: true })) ids.push(asset.id);
  expect(ids).toEqual(['one', 'two']);
  fetcher.mockImplementation(() => Promise.resolve(Response.json({ assets: [], nextCursor: 'repeat' })));
  await expect(async () => {
    for await (const asset of iterateAdjustAssets({ kind: 'sprite', allowAiGenerated: true })) {
      ids.push(asset.id);
    }
  }).rejects.toThrow('Catalogue cursor repeated');
});
