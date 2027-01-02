import { expect, it } from 'vitest';

import { workerLine } from './worker-status';

it('says when a worker that tells no step was last active (#5195)', () => {
  const activeAt = new Date(Date.now() - 2 * 60_000).toISOString();
  expect(workerLine({ state: 'in-progress', activeAt })).toBe('Working, last active 2 min. ago');
  expect(workerLine({ state: 'in-progress' })).toBe('Working');
});
