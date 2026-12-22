import { expect, it } from 'vitest';

import { boundaryProfileTerms } from '../src/profile-terms.js';

it('deduplicates emails and protects only multiword profile names', () => {
  expect(
    boundaryProfileTerms([
      { name: ' Alice Example ', email: 'alice@example.invalid' },
      { name: 'alice@example.invalid', email: 'alice@example.invalid' },
      { name: 'Handle', email: 'handle@example.invalid' },
      { name: ' Bob Example ', email: 'bob@example.invalid' },
    ]),
  ).toEqual(['Alice Example', 'alice@example.invalid', 'handle@example.invalid', 'Bob Example', 'bob@example.invalid']);
});

it('exempts a QA role label only when the account has QA provenance', () => {
  const player = {
    name: 'QA Player',
    email: 'qa-player@example.invalid',
    addedBy: 'u-admin:qa:old-run',
  };
  const maker = {
    name: 'QA Maker',
    email: 'qa-maker@example.invalid',
    qaEmail: 'qa-maker@example.invalid',
  };
  const renamed = { ...player, name: 'Casey Example' };
  const ordinary = { ...player, addedBy: 'u-admin', email: 'player@example.invalid' };
  expect(boundaryProfileTerms([player, maker, renamed, ordinary])).toEqual([
    player.email,
    maker.email,
    renamed.name,
    ordinary.name,
    ordinary.email,
  ]);
});
