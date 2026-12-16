import { expect, it } from 'vitest';

import { UnsafeOfferDelta, finalizeOfferPlan } from '../src/branches/offer-delta.js';
import { ids } from './release-fixtures.js';

it('refuses a plan whose expanded patches exceed the merge limit', () => {
  const auto = Array.from({ length: 8_000 }, (_, index) => ({
    op: 'replace' as const,
    path: ['globals', `setting-${index}`],
    value: index,
  }));
  expect(() => finalizeOfferPlan({ auto, conflicts: [] })).toThrow(UnsafeOfferDelta);
});

it('includes potential conflict resolutions in the merge size limit', () => {
  const conflicts = Array.from({ length: 8_000 }, (_, index) => {
    const path = `/globals/setting-${index}`;
    return {
      id: `conflict-${index}`,
      path,
      kind: 'both_changed' as const,
      ours: { path, before: null, after: index, txId: ids.tx1 },
      theirs: { path, before: null, after: -1, txId: ids.tx1 },
    };
  });
  expect(() => finalizeOfferPlan({ auto: [], conflicts })).toThrow(UnsafeOfferDelta);
});
