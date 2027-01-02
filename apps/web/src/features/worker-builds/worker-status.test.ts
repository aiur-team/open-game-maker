import { expect, it } from 'vitest';

import { workerWords } from './worker-status';

it('says when a worker that tells no step was last active (#5195)', () => {
  expect(workerWords({ activeAt: new Date(Date.now() - 2 * 60_000).toISOString() }).active).toBe('Active 2 min. ago');
  expect(workerWords({}).active).toBeUndefined();
});
