import { expect, it } from 'vitest';
import type { LockEntry } from '@ogm/contracts';

import { derivativeFailures } from '../src/derivative-rights.js';

function asset(id: string, license: string, attribution: string | null): LockEntry {
  return {
    id,
    path: 'art/fixture.png',
    sha256: 'a'.repeat(64),
    source: 'vendored',
    license,
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution },
    added: '2026-12-15',
  };
}

it('requires current catalogue rights even when a prior lock names the source', () => {
  const source = { ...asset('t1:fixture/item@1', 'CC0-1.0', null), source: 'library' as const };
  const derivative = { ...asset('t3:game/derivative', 'CC0-1.0', null), derived_from: [source.id] };
  expect(derivativeFailures([derivative], [source])).toEqual([
    expect.objectContaining({ detail: expect.stringContaining('source rights cannot be verified') }),
  ]);
  expect(derivativeFailures([derivative], [source], new Map([[source.id, source]]))).toEqual([]);
});

it('preserves mixed licences and combined attribution while refusing no-derivatives licences', () => {
  const first = asset('t1:first/item@1', 'CC0-1.0', 'First author');
  const second = asset('t1:second/item@1', 'MIT', 'Second author');
  const derivative = {
    ...asset('t3:game/derivative', 'LicenseRef-derived', 'First author; Second author'),
    derived_from: [first.id, second.id],
  };
  const verified = new Map([
    [first.id, first],
    [second.id, second],
  ]);
  expect(derivativeFailures([derivative], [], verified)).toEqual([]);
  expect(
    derivativeFailures(
      [{ ...derivative, rights: { ...derivative.rights, attribution: 'First author' } }],
      [],
      verified,
    ),
  ).not.toEqual([]);

  expect(
    derivativeFailures(
      [{ ...derivative, rights: { ...derivative.rights, attribution: 'No credit to First author; Second author' } }],
      [],
      verified,
    ),
  ).not.toEqual([]);

  const noDerivatives = asset(first.id, 'CC-BY-ND-4.0', 'First author');
  const derived = {
    ...asset('t3:game/derivative', noDerivatives.license, 'First author'),
    derived_from: [noDerivatives.id],
  };
  expect(derivativeFailures([derived], [], new Map([[noDerivatives.id, noDerivatives]]))).toContainEqual(
    expect.objectContaining({ detail: expect.stringContaining('prohibit derivatives') }),
  );
});
