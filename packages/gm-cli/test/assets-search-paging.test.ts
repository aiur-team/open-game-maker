import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { matchSummary } from '../src/commands/assets/search.js';
import { gm, library } from './helpers.js';

describe('gm assets search: count and paging (#1665)', () => {
  it('says how many matched in each pack and where the next page starts', () => {
    // Workers read only the first ten rows; the line is how they learn a second pack has the same thing.
    const line = matchSummary({ 'ssi-desert': 19, 'ssi-rural': 101, 'ssi-fantasy': 13 }, 0, 10);
    expect(line).toBe(
      '133 matches in 3 packs (showing 1-10): ssi-rural 101, ssi-desert 19, ssi-fantasy 13; next page: --offset 10',
    );
  });

  it('stays quiet when the page already shows everything', () => {
    expect(matchSummary({ a: 3 }, 0, 3)).toBeUndefined();
    expect(matchSummary({}, 0, 0)).toBeUndefined();
  });

  it('describes later and last pages', () => {
    expect(matchSummary({ a: 12 }, 10, 2)).toBe('12 matches in 1 pack (showing 11-12): a 12');
    expect(matchSummary({ a: 12 }, 20, 0)).toBe('12 matches in 1 pack (none at --offset 20): a 12');
  });

  it('caps the pack list at eight names', () => {
    const packs = Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`p${n}`, 10 - n]));
    expect(matchSummary(packs, 0, 10)).toContain('p7 3, 2 more packs; next page: --offset 10');
  });

  it('pages through the results with --offset and refuses a negative one', async () => {
    const env = { OGM_ASSETS_ROOT: library() };
    const all = await gm(['assets', 'search', 'orc', '--limit', '50'], { env });
    expect(all.code).toBe(0);
    const second = await gm(['assets', 'search', 'orc', '--limit', '1', '--offset', '1'], { env });
    expect(second.code).toBe(0);
    expect(second.out).toEqual(all.out.slice(1, 2));
    const bad = await gm(['assets', 'search', 'orc', '--offset', '-1'], { env });
    expect(bad.code).not.toBe(0);
  });

  it('shows where to continue an exact-pack inventory without search words', async () => {
    const root = library();
    const pack = 'kenney-mini-dungeon';
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack }] }));
    const env = { OGM_ASSETS_ROOT: root };
    const search = ['assets', 'search', '--pack', pack, '--kind', 'model'];
    const more = 'More results in this pack.';
    const all = await gm([...search, '--limit', '50'], { env });
    expect(all.code).toBe(0);
    expect(all.out.length).toBeGreaterThan(1);
    expect(all.err.join('\n')).not.toContain(more);

    const first = await gm([...search, '--limit', '1'], { env });
    expect(first.code).toBe(0);
    expect(first.out).toEqual(all.out.slice(0, 1));
    expect(first.err).toContain(`${more} Next page: --offset 1`);

    const last = await gm([...search, '--limit', '1', '--offset', String(all.out.length - 1)], { env });
    expect(last.code).toBe(0);
    expect(last.out).toEqual(all.out.slice(-1));
    expect(last.err.join('\n')).not.toContain(more);

    const json = await gm([...search, '--limit', '1', '--json', '--fields', 'id'], { env });
    expect(json.code).toBe(0);
    expect(json.out.map((line) => JSON.parse(line))).toEqual([{ id: first.out[0]!.split(' ')[0] }]);
    expect(json.err.join('\n')).not.toContain(more);
  });
});
