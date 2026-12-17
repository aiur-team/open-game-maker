import { expect, it } from 'vitest';
import { buildGamesCacheReport } from '../src/qa-games-cache.js';

it('accepts a cached games-origin cover beside a no-store logo and redacts the card token', () => {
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
  expect(report.ok).toBe(true);
  expect(JSON.stringify(report)).not.toContain('secret');
});
