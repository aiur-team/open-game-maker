import { expect, it } from 'vitest';

import { merge } from '../src/ops/merge.js';
import { contextWith, fakeRequest } from './helpers.js';

it('merges nothing but the commit that was checked (#4698)', async () => {
  const { request, calls } = fakeRequest((call) =>
    call.route.startsWith('GET') ? { head: { sha: 'newer' }, title: 'Add level' } : { merged: true, sha: 'merged' },
  );
  const op = { kind: 'merge', gameId: 'game-1', prNumber: 7 } as const;
  await expect(merge({ ...op, sha: 'checked' }, contextWith(request))).resolves.toMatchObject({ ok: false });
  expect(calls).toHaveLength(1);
  await expect(merge({ ...op, sha: 'newer' }, contextWith(request))).resolves.toEqual({ ok: true, sha: 'merged' });
});
