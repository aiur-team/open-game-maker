import { expect, it } from 'vitest';

import { keepEntries } from '../src/instance-lock.js';

const lock = (...entries: string[]) =>
  `lockfileVersion: '9.0'\n\npackages:\n\n${entries.join('\n')}\nsnapshots:\n\n  left@1.0.0: {}\n`;
const left = (extra = '') => `  left@1.0.0:\n    resolution: {integrity: sha512-a}\n${extra}`;
const pack = (sha: string) => `  '@gm/pack-example@file:${sha}.tgz':\n    resolution: {integrity: sha512-${sha}}\n`;

it('changes nothing about a package that stays, so no other game is affected', () => {
  const noticed = left('    deprecated: Use $& instead.\n');
  expect(keepEntries(lock(pack('one'), left()), lock(pack('two'), noticed))).toBe(lock(pack('two'), left()));
  expect(keepEntries(lock(pack('one'), noticed), lock(pack('two'), left()))).toBe(lock(pack('two'), noticed));
});

it('takes the new entry when the package itself changed', () => {
  const other = '  left@1.0.0:\n    resolution: {integrity: sha512-b}\n';
  expect(keepEntries(lock(left()), lock(other))).toBe(lock(other));
});
