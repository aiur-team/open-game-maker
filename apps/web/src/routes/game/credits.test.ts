import { beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { getCredits } from './credits';

vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: vi.fn().mockResolvedValue({ version: 1, packs: [] }),
}));

beforeEach(() => vi.clearAllMocks());

it("requests the lightweight display view of one build's credits", async () => {
  await getCredits('game/one', 'build one');
  expect(api).toHaveBeenCalledWith('/credits?view=display&gameId=game%2Fone&buildId=build+one');
});

it('falls back to the legacy query when the API does not yet support the display view', async () => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(400, {}));
  await getCredits('game', 'build');
  expect(api).toHaveBeenNthCalledWith(2, '/credits?gameId=game&buildId=build');
  vi.mocked(api).mockClear();
  vi.mocked(api).mockRejectedValueOnce(new ApiError(503, {}));
  await expect(getCredits('game', 'build')).rejects.toMatchObject({ status: 503 });
  expect(api).toHaveBeenCalledOnce();
});
