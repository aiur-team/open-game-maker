import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { buildGamesCacheReport, type CacheRun } from '../src/qa-games-cache.js';
import { listArtReport } from '../src/qa-list-art.js';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/qa-games-cache-second-load.json', import.meta.url), 'utf8'),
) as CacheRun;

it('fails when a picture of the list comes from the host or is downloaded again', () => {
  const card = (digit: string, type = 'png') => `https://games.example.test/card/${digit.repeat(64)}.${type}?t=pass`;
  const kept = {
    title: 'Kept',
    releaseState: 'released',
    stats: { version: '1.0.0' },
    coverUrl: card('1'),
    trailerUrl: card('2', 'mp4'),
  };
  const visits = (...bytes: number[]) => bytes.map((transferSize) => ({ transferSize }));
  const seen = new Map([
    [card('1'), visits(900, 0)],
    // A trailer goes on where its first part ended.
    [card('2', 'mp4'), visits(1000, 5000)],
  ]);
  expect(listArtReport([kept], seen)).toEqual({ notKept: [], again: [] });

  const host = { ...kept, title: 'Host', logoUrl: 'https://host.example.test/m/g/b/secret/media/logo.png' };
  expect(listArtReport([{ ...host, stats: {} }], seen).notKept).toEqual([]);
  const bad = listArtReport([host], new Map([[card('1'), visits(900, 900)]]));
  expect(bad).toEqual({ notKept: ['Host: logoUrl'], again: [{ file: `${'1'.repeat(64)}.png`, bytes: 900 }] });
  for (const listArt of [
    { ...bad, again: [] },
    { ...bad, notKept: [] },
  ])
    expect(buildGamesCacheReport({ ...fixture, listArt }).ok).toBe(false);
  expect(buildGamesCacheReport({ ...fixture, listArt: { notKept: [], again: [] } }).ok).toBe(
    buildGamesCacheReport(fixture).ok,
  );
});
