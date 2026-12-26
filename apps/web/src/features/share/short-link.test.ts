import { beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { shortSnapshotLink } from './short-link';

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
const mockedApi = vi.mocked(api);
beforeEach(() => {
  mockedApi.mockReset();
});

const long = `${window.location.origin}/g/g_1?build=build_1&snapshot=snap_1&scenario=yard&seed=7`;

it('names the moment to the API and shares the short link', async () => {
  mockedApi.mockResolvedValue({ path: '/s/12bc34' });
  expect(await shortSnapshotLink(long)).toBe(`${window.location.origin}/s/12bc34`);
  expect(mockedApi).toHaveBeenCalledWith(
    '/short-links',
    expect.objectContaining({
      method: 'POST',
      json: { kind: 'snapshot', gameId: 'g_1', snapshotId: 'snap_1', scenario: 'yard', seed: 7 },
    }),
  );
});

it('shares the long link when there is no short one', async () => {
  mockedApi.mockRejectedValue(new ApiError(404, { error: 'not_found' }));
  expect(await shortSnapshotLink(long)).toBe(long);
});

it('takes nothing but a short link for an answer', async () => {
  for (const answer of [{}, { path: '//elsewhere.example' }]) {
    mockedApi.mockResolvedValue(answer);
    expect(await shortSnapshotLink(long)).toBe(long);
  }
});
