import { expect, it } from 'vitest';

import { setVisibility } from '../src/ops/set-visibility.js';
import { contextWith, fakeRequest } from './helpers.js';

it('keeps a game private for good once the host granted it files, and says how to resolve it (#3660)', async () => {
  const repository = { owner: 'alice', name: 'castle', visibility: 'private', path: '', slug: 'castle-game' } as const;
  const set = (visibility: 'public' | 'private', hadFileGrants?: true) =>
    setVisibility(
      { kind: 'set_visibility', gameId: 'game-1', visibility },
      contextWith(fakeRequest(() => ({})).request, {}, { ...repository, ...(hadFileGrants ? { hadFileGrants } : {}) }),
    );
  await expect(set('public', true)).resolves.toMatchObject({
    ok: false,
    verdict: { reasons: [{ code: 'rights', detail: expect.stringContaining('to a new repository') }] },
  });
  await expect(set('private', true)).resolves.toEqual({ ok: true, sha: 'private' });
  await expect(set('public')).resolves.toEqual({ ok: true, sha: 'public' });
});
