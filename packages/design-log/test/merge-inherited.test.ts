import { expect, it } from 'vitest';

import { sideDelta } from '../src/merge.js';
import { baseDoc, transaction } from './helpers.js';

it('treats inherited object names as missing when adding a design field', () => {
  const doc = baseDoc();
  const tx = transaction(1, [], [{ op: 'add', path: ['globals', 'toString'], value: 'offered' }]);
  expect(sideDelta(doc, [tx])).toMatchObject({
    '/globals/toString': { before: undefined, after: 'offered', txId: tx.id },
  });
});
