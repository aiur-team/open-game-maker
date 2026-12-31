import { expect, it } from 'vitest';

import { explicitSecret } from '../../src/boundary/rules/secret.js';

it('knows an access key of an agent as a secret (#4768)', () => {
  const agent = 'oga1.agt_01JF0000000000000000000000';
  expect(explicitSecret(`use ${agent}.${'a'.repeat(43)} for this`)).toBe(true);
  expect(explicitSecret(`the agent ${agent} is not a key`)).toBe(false);
});
