import { expect, it } from 'vitest';

import { diagnosticHasSecret } from '../../src/boundary/rules/secret.js';

it.each(['core', 'instance'])("names a vendored %s archive whatever its commit's hash is", (kind) => {
  /* This commit's characters made the path look like a random key (#5329). */
  const archive = `vendor/${kind}/3849a5261ef7/gm-sdk-0.0.0-${kind}.3849a5261ef7.tgz`;
  expect(diagnosticHasSecret(`${archive} does not match the host build of ${kind} 3849a5261ef7`)).toBe(false);
  expect(diagnosticHasSecret(`ogm/${archive}`)).toBe(false);
});

it('still withholds a key beside or in such a folder', () => {
  const key = 'Zk3vQ9xL2mT7pW4sR8yB6nC1dF5gH0jKaE';
  expect(diagnosticHasSecret(`vendor/core/3849a5261ef7/${key}.tgz`)).toBe(true);
  expect(diagnosticHasSecret(`vendor/core/${key}/gm-sdk-0.tgz`)).toBe(true);
});
