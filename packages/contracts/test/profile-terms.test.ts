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
