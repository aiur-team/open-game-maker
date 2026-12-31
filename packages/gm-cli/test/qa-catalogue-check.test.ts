import { expect, it, vi } from 'vitest';
import {
  auditedAudioSnapshot,
  CatalogueAuditClock,
  catalogueAudioMedia,
  catalogueAudioTiles,
  catalogueBrowserInterrupted,
  catalogueIdentity,
  cataloguePageProblem,
  requireCatalogueDeployment,
  requireCatalogueIdentity,
  sampleCatalogueAudio,
} from '../src/qa-catalogue-check.js';
import { webDeploymentSha } from '../src/qa-deployment.js';

it('rejects empty, malformed and wrong-kind catalogue results', () => {
  expect(cataloguePageProblem({ assets: [] }, 'music')).toBe('no assets returned');
  expect(cataloguePageProblem({ assets: [{}] }, 'music')).toBe('invalid asset');
  expect(cataloguePageProblem({ assets: [{ title: 'Sprite', kind: 'sprite' }] }, 'music')).toBe(
    'asset does not match the selected kind',
  );
  expect(cataloguePageProblem({ assets: [{ title: 'Music', kind: 'music' }] }, 'music')).toBeUndefined();
  expect(
    cataloguePageProblem(
      {
        assets: [
          { title: 'Tile', kind: 'tile' },
          { title: 'Sheet', kind: 'sheet' },
        ],
      },
      'sprite',
    ),
  ).toBeUndefined();
  expect(
    cataloguePageProblem({ assets: [{ title: 'Pack', kind: 'model', kinds: ['sheet'] }] }, 'sprite'),
  ).toBeUndefined();
  expect(
    cataloguePageProblem({ assets: [{ title: 'Pack', kind: 'sprite', kinds: ['sprite', 'music'] }] }, 'music'),
  ).toBeUndefined();
});

it('classifies browser crashes and disconnects as interrupted audits', () => {
  expect(catalogueBrowserInterrupted(new Error('page crashed'), false, true)).toBe(true);
  expect(catalogueBrowserInterrupted(new Error('Target page, context or browser has been closed'), false, true)).toBe(
    true,
  );
  expect(catalogueBrowserInterrupted(new Error('timeout'), true, true)).toBe(true);
  expect(catalogueBrowserInterrupted(new Error('timeout'), false, false)).toBe(true);
  expect(catalogueBrowserInterrupted(new Error('missing tile'), false, true)).toBe(false);
});

it('detects an API or catalogue change even if the web deployment is unchanged', async () => {
  const identity = { generation: 'generation-1', version: 'version-1', startedAtMs: 123 };
  const response = (value: unknown) => (async () => new Response(JSON.stringify(value))) as typeof fetch;
  expect(await catalogueIdentity('https://app.example', 'qa=secret', response(identity))).toEqual(identity);
  await expect(
    requireCatalogueIdentity('https://app.example', 'qa=secret', identity, response({ ...identity, startedAtMs: 124 })),
  ).rejects.toThrow('catalogue changed');
  await expect(
    catalogueIdentity('https://app.example', 'qa=secret', response({ ...identity, generation: '' })),
  ).rejects.toThrow('invalid catalogue identity');
});

it('checks later audio pages and rejects a repeated cursor', async () => {
  const first = { assets: [{ id: 'one', title: 'One', kind: 'music' }], nextCursor: 'next' };
  const next = async () => ({ assets: [{ id: 'two', title: 'Two', kind: 'music' }], nextCursor: null });
  expect((await catalogueAudioTiles(first, 'music', next)).map(({ id, title }) => ({ id, title }))).toEqual([
    { id: 'one', title: 'One' },
    { id: 'two', title: 'Two' },
  ]);
  await expect(catalogueAudioTiles(first, 'music', async () => first)).rejects.toThrow('repeated catalogue cursor');
  await expect(
    catalogueAudioTiles(first, 'music', async () => ({
      assets: [{ id: 'bad', title: 'Bad', kind: 'sfx' }],
      nextCursor: null,
    })),
  ).rejects.toThrow('selected kind');
});

it('gives each audio category an equal share of the time left, and a full audit no limit', () => {
  let now = 0;
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const clock = new CatalogueAuditClock(false);
    clock.startAudioKind(); // Music: 100 s of the 300 s.
    now = 99_000;
    expect(clock.expired('Music')).toBe(false);
    now = 100_000;
    expect(clock.expired('Music 2-3 of 3')).toBe(true);
    clock.startAudioKind(); // SFX: half of the 200 s left.
    now = 199_000;
    expect(clock.expired('SFX')).toBe(false);
    now = 200_000;
    expect(clock.expired('SFX 3-3 of 3')).toBe(true);
    clock.startAudioKind(); // Voices: the last 100 s.
    now = 299_000;
    expect(clock.expired('Voices')).toBe(false);
    expect(clock.report()).toContain('partial: the 5 min limit stopped it before Music 2-3 of 3, SFX 3-3 of 3');
    const full = new CatalogueAuditClock(true);
    full.startAudioKind();
    now = 10 ** 12;
    expect(full.expired('Music')).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

it('samples across the listing and includes assets changed since the last pass', () => {
  const tiles = Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: String(i), fingerprint: String(i) }));
  const previous = Object.fromEntries(tiles.map((tile) => [tile.id, tile.fingerprint]));
  previous['1'] = 'old';
  const sample = sampleCatalogueAudio(tiles, previous);
  expect(sample.map((tile) => tile.id)).toEqual(['0', '1', '50', '99']);
  expect(sampleCatalogueAudio(tiles, undefined)).toHaveLength(3);
});

it('leaves failed and unreached audio out of the last-pass record so the next run retries them', () => {
  const tiles = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, fingerprint: id }));
  // a passed, b failed (unchanged since the last pass), d is new and was cut off by the time limit, c was not selected.
  const next = auditedAudioSnapshot(tiles, [tiles[0]!, tiles[1]!, tiles[3]!], new Set(['a']));
  expect(next).toEqual({ a: 'a', c: 'c' });
  expect(sampleCatalogueAudio(tiles, next, 0).map((tile) => tile.id)).toEqual(['b', 'd']);
});

it('marks collection cards and audio without any preview in the listing', async () => {
  const page = {
    assets: [
      { id: 'pack', title: 'Pack', kind: 'sfx', cardType: 'collection', previews: {} },
      { id: 'bare', title: 'Bare', kind: 'sfx', cardType: null, previews: {} },
      { id: 'clip', title: 'Clip', kind: 'sfx', previews: { clip: '/api/catalog/clip' } },
    ],
    nextCursor: null,
  };
  const tiles = await catalogueAudioTiles(page, 'sfx', async () => page);
  expect(tiles.map(({ id, collection, noPreview }) => ({ id, collection, noPreview }))).toEqual([
    { id: 'pack', collection: true, noPreview: false },
    { id: 'bare', collection: false, noPreview: true },
    { id: 'clip', collection: false, noPreview: false },
  ]);
});

it('requires a valid deployment identity for every audit', async () => {
  const sha = 'a'.repeat(40);
  const ok = (async () => new Response(JSON.stringify({ sha }))) as typeof fetch;
  const bad = (async () => new Response(JSON.stringify({ sha: 'unknown' }))) as typeof fetch;
  expect(await webDeploymentSha('https://app.example', ok)).toBe(sha);
  await expect(requireCatalogueDeployment('https://app.example', 'b'.repeat(40), ok)).rejects.toThrow(
    'deployment changed',
  );
  await expect(webDeploymentSha('https://app.example', bad)).rejects.toThrow('invalid deployment marker');
});

it('names the audio media status behind a disabled Play button', () => {
  const seen = new Map([
    ['/api/catalog/assets/a%2Fb%401/media/source', '404'],
    ['/api/catalog/assets/other/media/source', '200'],
  ]);
  expect(catalogueAudioMedia(seen, 'a/b@1')).toBe('source 404');
  expect(catalogueAudioMedia(seen, 'missing')).toBe('no audio request was made');
});
