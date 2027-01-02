import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import type { DesignSnapshot } from '../../features/editor/api';

const api = vi.hoisted(() => ({
  getDesignSnapshot: vi.fn(),
  getOptionalReapply: vi.fn(),
  submitReapply: vi.fn(),
}));
vi.mock('../../features/editor/api', () => api);
const lease = { sessionId: 's', token: 7 };
vi.mock('./merge/use-merge', () => ({
  withLease: (_game: string, _branch: string, change: (held: typeof lease) => unknown) => change(lease),
}));

import { useReadyBuild } from './use-ready-build';

const old = { rev: 1, buildId: 'old', doc: {} } as DesignSnapshot;
const next = { rev: 2, buildId: 'new', doc: {} } as DesignSnapshot;
const answered = { ...next, rev: 3 };
const none = { carried: [], renamed: [], needsChoice: [], conflicts: [], dropped: [] };
const report = { ...none, conflicts: [{ key: 'speed@global', mine: 1, builder: 2 }] };
const jobs = [{ id: 'j', branchId: 'main', state: 'done', updatedAt: '2027-01-02T00:00:00Z' }] as never;
const adopted = { gameId: 'g', branch: 'main', snapshot: answered };

const open = (canEdit = true) => {
  const setAdopted = vi.fn();
  const props = { gameId: 'g', branch: 'main', jobBranch: 'main', canEdit, activeSnapshot: old, jobs, setAdopted };
  return { setAdopted, ...renderHook(() => useReadyBuild(props)) };
};

beforeEach(() => {
  vi.resetAllMocks();
  api.getDesignSnapshot.mockResolvedValueOnce(next).mockResolvedValue(answered);
  api.getOptionalReapply.mockResolvedValue({ available: true, value: report });
});

it('asks the maker first, sends the pick with a lease and then opens the build', async () => {
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild?.report).toBe(report));
  expect(setAdopted).not.toHaveBeenCalled();
  const answers = [{ key: 'speed@global', choice: 'use_builder' as const }];
  await act(() => result.current.confirmBuild(answers));
  expect(api.submitReapply).toHaveBeenCalledWith('g', 'main', 'new', lease, answers);
  expect(setAdopted).toHaveBeenCalledWith(adopted);
  expect(result.current.pendingBuild).toBeUndefined();
});

it('asks again when the page changed before the answer came', async () => {
  let answer: (value: DesignSnapshot) => void = () => undefined;
  api.getDesignSnapshot.mockReset();
  api.getDesignSnapshot.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue(next);
  const props = { gameId: 'g', branch: 'main', jobBranch: 'main', canEdit: true, jobs, setAdopted: vi.fn() };
  const { result, rerender } = renderHook((activeSnapshot) => useReadyBuild({ ...props, activeSnapshot }), {
    initialProps: old,
  });
  rerender({ ...old, rev: 2 });
  answer(next);
  await waitFor(() => expect(result.current.pendingBuild?.report).toBe(report));
});

it('opens the build when a change made meanwhile left nothing to choose', async () => {
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  api.submitReapply.mockRejectedValue(new ApiError(409, { error: 'answer_conflict' }));
  api.getOptionalReapply.mockResolvedValue({ available: true, value: none });
  await act(() => result.current.confirmBuild([{ key: 'speed@global', choice: 'keep_mine' }]));
  expect(setAdopted).toHaveBeenCalledWith(adopted);
});

it.each([
  ['somebody who only plays', false],
  ['a maker whose changes can not be compared', true],
])('opens the build at once for %s', async (_who, canEdit) => {
  api.getOptionalReapply.mockRejectedValue(new ApiError(422, { error: 'build_manifest_invalid' }));
  const { result, setAdopted } = open(canEdit);
  await waitFor(() => expect(setAdopted).toHaveBeenCalledWith({ ...adopted, snapshot: next }));
  expect(result.current.pendingBuild).toBeUndefined();
  expect(api.getOptionalReapply).toHaveBeenCalledTimes(canEdit ? 1 : 0);
});
