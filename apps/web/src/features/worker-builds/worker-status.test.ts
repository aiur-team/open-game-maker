import { expect, it } from 'vitest';

import { lastActive } from './worker-status';

it('says when a worker that tells no step was last active (#5195)', () => {
  expect(lastActive(new Date(Date.now() - 2 * 60_000).toISOString())).toBe('Active 2 min. ago');
  expect(lastActive()).toBeUndefined();
});
