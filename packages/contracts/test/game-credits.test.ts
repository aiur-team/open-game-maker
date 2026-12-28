import { describe, expect, it } from 'vitest';

import { builtGameManifestSchema, creditRows, gameManifestSchema, type CreditPack } from '../src/index.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');

it('carries the credits a game writes itself, and never lets a bad list stop a published game', () => {
  const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
  const credits = ['Levels by Ada Example', 'Music by Ben Example'];
  expect(gameManifestSchema.parse({ ...manifest, credits }).credits).toEqual(credits);
  expect(gameJson({ ...manifest, credits })).toBe(true);
  for (const bad of ['Levels by Ada Example', [''], ['a'.repeat(81)], Array(41).fill('a')]) {
    expect(gameManifestSchema.safeParse({ ...manifest, credits: bad }).success).toBe(false);
    expect(gameJson({ ...manifest, credits: bad })).toBe(false);
    expect(builtGameManifestSchema.parse({ ...manifest, credits: bad }).credits).toBeUndefined();
  }
});

// The credits page names a licence only when it is a public one, and in words a player knows (#3833).
describe('credit rows', () => {
  const pack = (id: string, license: string, changes: Partial<CreditPack> = {}): CreditPack => ({
    pack: id,
    title: id,
    licenseSource: 'License.txt',
    attribution: 'Example Artist',
    source: { label: 'Example', url: 'https://example.test/source' },
    license,
    private: false,
    contributes: ['art'],
    ...changes,
  });

  it.each([
    ['CC0-1.0', 'CC0'],
    ['CC-BY-4.0', 'CC BY 4.0'],
    ['CC-BY-SA-3.0', 'CC BY-SA 3.0'],
    ['OFL-1.1', 'SIL Open Font License'],
    ['MIT', 'MIT'],
    ['Zlib', 'zlib License'],
    ['Public Domain', 'Public Domain'],
    ['LicenseRef-made-by-agent', undefined],
    ['LicenseRef-shop AND CC-BY-4.0', 'CC BY 4.0'],
    ['(MIT OR LicenseRef-shop) AND OFL-1.1', 'MIT, SIL Open Font License'],
  ])('names the licence %s as %s and keeps the pack, its maker and its link', (license, name) => {
    expect(creditRows([pack('tiles', license)])).toEqual([
      {
        pack: 'tiles',
        title: 'tiles',
        role: 'art',
        url: 'https://example.test/source',
        maker: 'Example Artist',
        license: name,
      },
    ]);
  });

  it('lists a changed pack once, with everything it gave the game', () => {
    const changed = (id: string, role: string) =>
      pack(id, 'LicenseRef-shop', { source: { label: 'tiles' }, contributes: [role] });
    expect(
      creditRows([
        pack('tiles', 'LicenseRef-shop'),
        changed('cellar:derived:tiles', 'sprites'),
        changed('cellar:derived:cellar:derived:tiles', 'font'),
      ]),
    ).toMatchObject([{ title: 'tiles', role: 'art · font · sprites', maker: 'Example Artist' }]);
  });

  // Dropping one of these would lose the only mention of a maker or of a licence that has to be named.
  it.each([
    ['its original is not listed', []],
    ['the original does not name its maker', [pack('tiles', 'CC-BY-4.0', { attribution: 'none required' })]],
    ['the original has another licence', [pack('tiles', 'CC0-1.0')]],
  ])('keeps a changed pack when %s', (_reason, originals) => {
    const rows = creditRows([...originals, pack('cellar:derived:tiles', 'CC-BY-4.0', { source: { label: 'tiles' } })]);
    expect(rows).toHaveLength(originals.length + 1);
    expect(rows).toContainEqual(
      expect.objectContaining({ title: 'Tiles', maker: 'Example Artist', license: 'CC BY 4.0' }),
    );
  });

  it('keeps a pack made from two others until both are listed', () => {
    const titles = (...packs: CreditPack[]) => creditRows(packs).map((row) => row.title);
    const mix = pack('cellar:derived:tiles+trees', 'CC0-1.0', { source: { label: 'tiles, trees' } });
    expect(titles(pack('tiles', 'CC0-1.0'), mix)).toEqual(['tiles', 'Tiles, Trees']);
    expect(titles(pack('tiles', 'CC0-1.0'), pack('trees', 'CC0-1.0'), mix)).toEqual(['tiles', 'trees']);
  });
});
