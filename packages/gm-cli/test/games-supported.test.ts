import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const upstream = 'a'.repeat(40);
const coreRevision = 'b'.repeat(40);
const recipeRevision = 'c'.repeat(40);
const recipeDigest = 'd'.repeat(64);
const game = {
  id: 'fixture-game',
  title: 'Fixture game',
  description: 'An original test fixture.',
  media: [{ kind: 'image', url: 'https://example.test/image.png', alt: 'Game view', credit: 'Author' }],
  releases: [
    {
      version: '1.0.0',
      upstream: { repository: 'https://github.com/example/game', revision: upstream, version: 'v1' },
      licenses: [{ name: 'MIT', scope: 'Game source and assets' }],
      recipe: {
        repository: 'https://github.com/example/recipes',
        revision: recipeRevision,
        path: 'integration/recipe.json',
        patches: [],
        sha256: recipeDigest,
      },
      shims: [{ package: '@gm/sdk', entry: '@gm/sdk/shim-mgba', version: '0.0.0-core.bbbbbbbbbbbb', coreRevision }],
      compatibility: {
        devices: ['Desktop browser'],
        controls: ['Keyboard'],
        editor: 'Chat editing',
        saves: 'Battery saves',
        limitations: ['No touch testing'],
      },
      verification: { date: '2026-12-10', evidence: 'https://example.test/proofs/1' },
    },
  ],
};
const catalog = { schemaVersion: 1, games: [game] };
const emptyCatalog = { schemaVersion: 1, games: [] };

function saveCatalog(data: string | object) {
  const cwd = tempDir();
  writeFileSync(join(cwd, 'catalog.json'), typeof data === 'string' ? data : JSON.stringify(data));
  return { cwd };
}

it('lists supported titles and shows the selected title and its exact pins', async () => {
  const options = saveCatalog(catalog);
  const list = await gm(['games', 'supported', '--catalog', 'catalog.json'], options);
  expect(list).toEqual({ code: 0, err: [], out: ['fixture-game  Fixture game'] });

  const detail = await gm(['games', 'supported', game.id, '--catalog', 'catalog.json'], options);
  expect(detail.code).toBe(0);
  expect(detail.err).toEqual([]);
  for (const field of [
    game.title,
    upstream,
    recipeRevision,
    recipeDigest,
    coreRevision,
    '@gm/sdk/shim-mgba',
    '0.0.0-core.bbbbbbbbbbbb',
    'Desktop browser',
    'Battery saves',
    'No touch testing',
  ]) {
    expect(detail.out.join('\n')).toContain(field);
  }
});

it('prints the list and detail API shapes in JSON output', async () => {
  const options = saveCatalog(catalog);
  const list = await gm(['games', 'supported', '--catalog', 'catalog.json', '--json'], options);
  const detail = await gm(['games', 'supported', game.id, '--catalog', 'catalog.json', '--json'], options);
  expect(list).toMatchObject({ code: 0, err: [] });
  expect(list.out.map((line) => JSON.parse(line))).toEqual([catalog]);
  expect(detail).toMatchObject({ code: 0, err: [] });
  expect(detail.out.map((line) => JSON.parse(line))).toEqual([{ game }]);
});

it('escapes terminal controls in JSON without changing the catalog values', async () => {
  const entry = { ...game, title: 'Fixture\u0085game\u200e title' };
  const data = { ...catalog, games: [entry] };
  const options = saveCatalog(data);
  const flags = ['--catalog', 'catalog.json', '--json'];

  const list = await gm(['games', 'supported', ...flags], options);
  const detail = await gm(['games', 'supported', game.id, ...flags], options);
  expect(list.out.map((line) => JSON.parse(line))).toEqual([data]);
  expect(detail.out.map((line) => JSON.parse(line))).toEqual([{ game: entry }]);
  expect([...list.out, ...detail.out].join('')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
});

it('limits the text listing while keeping the JSON catalog intact', async () => {
  const data = { ...catalog, games: [game, { ...game, id: 'another-game' }] };
  const options = saveCatalog(data);
  const args = ['games', 'supported', '--catalog', 'catalog.json', '--limit', '1'];

  const list = await gm(args, options);
  const json = await gm([...args, '--json'], options);
  expect(list).toEqual({ code: 0, err: [], out: ['fixture-game  Fixture game', '+1 more  (--limit 2)'] });
  expect(json.out.map((line) => JSON.parse(line))).toEqual([data]);
});

it('handles an empty catalog and reports an unknown entry without printing a result', async () => {
  const options = saveCatalog(emptyCatalog);
  const list = await gm(['games', 'supported', '--catalog', 'catalog.json'], options);
  const json = await gm(['games', 'supported', '--catalog', 'catalog.json', '--json'], options);
  const missing = await gm(['games', 'supported', game.id, '--catalog', 'catalog.json'], options);
  expect(list).toEqual({ code: 0, err: [], out: ['No supported games in this catalog.'] });
  expect(json).toEqual({ code: 0, err: [], out: [JSON.stringify(emptyCatalog)] });
  expect(missing).toMatchObject({ code: 2, out: [], err: [expect.stringContaining('unknown supported-game ID')] });
});

it('rejects unreadable, malformed and invalid catalog files', async () => {
  const unsupportedCatalog = structuredClone(catalog);
  unsupportedCatalog.games[0]!.releases[0]!.upstream.revision = 'main';
  const options = saveCatalog(unsupportedCatalog);
  const unreadable = await gm(['games', 'supported', '--catalog', 'missing.json'], options);
  const malformed = await gm(['games', 'supported', '--catalog', 'catalog.json'], saveCatalog('not JSON'));
  const invalid = await gm(['games', 'supported', '--catalog', 'catalog.json'], options);
  expect(unreadable).toMatchObject({ code: 1, out: [], err: ['cannot read the supported-games catalog as JSON'] });
  expect(malformed).toMatchObject({ code: 1, out: [], err: ['cannot read the supported-games catalog as JSON'] });
  expect(invalid).toMatchObject({
    code: 1,
    out: [],
    err: [expect.stringContaining('invalid supported-games catalog at games.0.releases.0.upstream.revision')],
  });
});
