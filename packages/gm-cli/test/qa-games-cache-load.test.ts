import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import {
  buildAfterPublishReport,
  buildGameLoadReport,
  buildGamesCacheReport,
  type CacheRun,
} from '../src/qa-games-cache.js';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/qa-games-cache-second-load.json', import.meta.url), 'utf8'),
) as CacheRun;
const first = [
  { url: 'https://api.test/api/v1/artifacts/bytes/g/b/big.bin', bytes: 6_000_000 },
  { url: 'https://games.test/frame-bootstrap/g/b/index.html', bytes: 1_200_000 },
];
const warm = buildGameLoadReport(first, [
  { url: 'https://api.test/api/v1/artifacts/bytes/g/b/index.html', bytes: 900 },
]);

it('reports the second-load image, API and game evidence and passes only when all were kept', () => {
  expect(buildGamesCacheReport({ ...fixture, gameLoad: warm })).toMatchObject({
    game: 'blobs',
    viewport: { width: 390, height: 844 },
    logo: {
      status: 200,
      transferSize: 0,
      cacheControl: 'public, max-age=31536000, immutable',
      cache: 'cache (memory/disk unknown)',
    },
    thumbnail: { status: 200, transferSize: 0, cache: 'cache (memory/disk unknown)' },
    gamesListApi: { status: 200, duration: 842.4 },
    gameLoad: { firstBytes: 7_200_000, secondBytes: 900, ok: true },
    ok: true,
  });
});

it('fails when the second game load moves more than 5% of the first, and names what came again', () => {
  const cold = buildGameLoadReport(first, first);
  expect(cold).toMatchObject({ ratio: 1, ok: false });
  expect(cold.repeated[0]).toEqual(first[0]);
  expect(buildGameLoadReport([], []).ok).toBe(false);
  expect(buildGamesCacheReport({ ...fixture, gameLoad: cold }).ok).toBe(false);
  expect(buildGamesCacheReport(fixture).ok).toBe(false);
});

it('fails a version bump that downloads an unchanged hash again, whatever its URL', () => {
  const report = buildAfterPublishReport({
    game: 'blobs',
    buildId: 'new',
    previousBuildId: 'old',
    previous: [{ sourcePath: 'sprites/a.png', url: '/bytes/old/sprites/a.png', identity: 'same', bytes: 10 }],
    current: [{ sourcePath: 'sprites/a.png', url: '/bytes/new/sprites/a.png', identity: 'same', bytes: 10 }],
    samples: [{ url: '/bytes/new/sprites/a.png', transferSize: 10 }],
  });
  expect(report.unexpectedTransfers).toMatchObject([{ path: 'sprites/a.png', bytes: 10 }]);
  expect(report.ok).toBe(false);
});

// #3356: the games list and game detail JSON (about 450 KB per open) are app state, not game files; counted, they
// alone failed a Blobs reload. They are reported beside the result instead.
it('reports app API JSON beside the budget instead of counting it', () => {
  const report = buildGameLoadReport(first, [
    { url: 'https://api.test/api/v1/games', bytes: 125_000 },
    { url: 'https://api.test/api/v1/games/g', bytes: 59_000 },
    { url: 'https://api.test/api/v1/artifacts/bytes/g/b/index.html', bytes: 900 },
  ]);
  expect(report).toMatchObject({ secondBytes: 900, appApiBytes: { first: 0, second: 184_000 }, ok: true });
  expect(report.repeated.map((sample) => sample.url)).toEqual([
    'https://api.test/api/v1/artifacts/bytes/g/b/index.html',
  ]);
});
