import { expect, it } from 'vitest';
import { buildGamesCacheReport } from '../src/qa-games-cache.js';

it('fails a no-store logo that downloads again beside a cached cover, and redacts the card token', () => {
  const logoUrl = 'https://app.example.test/logo.png';
  const thumbnailUrl = 'https://games.example.test/m/g/build/secret/media/thumbnail.png';
  const base = { status: 200, duration: 1 };
  const logo = { ...base, url: logoUrl, transferSize: 100, cacheControl: 'no-store', cache: 'network' as const };
  const thumbnail = {
    ...base,
    url: thumbnailUrl,
    transferSize: 0,
    cacheControl: 'private, max-age=31536000, immutable',
    cache: 'cache (memory/disk unknown)' as const,
  };
  const report = buildGamesCacheReport({
    game: 'blobs',
    api: null,
    logoUrl,
    thumbnailUrl,
    resources: [logo, thumbnail],
    firstResources: [logo, { ...thumbnail, transferSize: 100, cache: 'network' as const }],
  });
  expect(report.thumbnail).toMatchObject({ transferSize: 0, cache: 'cache (memory/disk unknown)' });
  expect(report.ok).toBe(false);
  expect(JSON.stringify(report)).not.toContain('secret');
});
