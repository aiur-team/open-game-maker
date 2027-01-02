import { beforeEach, expect, it, vi } from 'vitest';

import { getBuildDesign, getDesignSnapshot, getOptionalPublished } from '../../features/editor/api';
import { ApiError } from '../../lib/api/client';
import { loadGameDesign } from './load-design';

vi.mock('../../features/editor/api');

const release = {
  available: true,
  modified: true,
  value: { gameId: 'game', buildId: 'build', id: 'release' },
} as const;
const snapshot = { rev: 1, buildId: 'build', doc: { schemaVersion: 1 as const, globals: {}, entities: {} } };
const maker = { gameId: 'game', branch: 'main', canInspect: true, publicPlay: false, publishedSlice: false };

beforeEach(() => {
  // As on production (#3723): no drafts, and a design only for the live release.
  vi.mocked(getDesignSnapshot).mockRejectedValue(new ApiError(404, {}));
  vi.mocked(getOptionalPublished).mockResolvedValue(release);
  vi.mocked(getBuildDesign).mockImplementation(async (_game, build) => {
    if (build !== release.value) throw new ApiError(404, {});
    return snapshot;
  });
});

it.each([true, false])('opens the live version from a link without a mode (maker: %s)', async (canInspect) => {
  expect(await loadGameDesign({ ...maker, canInspect, wantsEdit: false })).toEqual({ snapshot, release });
});

it.each([{ wantsEdit: true }, { wantsEdit: false, branch: 'other' }])(
  'does not open the live version in place of a draft that somebody asked for (%o)',
  async (asked) => {
    await expect(loadGameDesign({ ...maker, ...asked })).rejects.toThrow(ApiError);
    expect(getBuildDesign).not.toHaveBeenCalled();
  },
);

it('opens the draft for its maker where drafts are kept', async () => {
  vi.mocked(getDesignSnapshot).mockResolvedValue(snapshot);
  const draft = { snapshot, release: undefined };
  /* Where the draft is the released build, it starts as that (#5067). */
  expect(await loadGameDesign({ ...maker, wantsEdit: false })).toEqual({ ...draft, live: release.value });
  vi.mocked(getOptionalPublished).mockReturnValue(new Promise(() => {}));
  expect(await loadGameDesign({ ...maker, wantsEdit: false })).toEqual(draft);
});

it('opens the live version from a link without a mode while the studio does not answer', async () => {
  vi.mocked(getDesignSnapshot).mockRejectedValue(new ApiError(503, { error: 'studio_unavailable' }));
  expect(await loadGameDesign({ ...maker, wantsEdit: false })).toEqual({ snapshot, release });
  await expect(loadGameDesign({ ...maker, wantsEdit: true })).rejects.toThrow(ApiError);
});
