import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import type { DesignSnapshot } from '../../features/editor/api';

const api = vi.hoisted(() => ({
  getDesignSnapshot: vi.fn(),
  getOptionalReapply: vi.fn(),
  submitReapply: vi.fn(),
  NO_BUILD_ID: 'none',
}));
vi.mock('../../features/editor/api', () => api);
vi.mock('../../features/editor/reapply-api', () => api);
const lease = { sessionId: 's', token: 7 };
const taken = vi.hoisted(() => ({ byOther: false }));
vi.mock('./merge/use-merge', () => {
  class LeaseTaken extends Error {}
  const withLease = (_game: string, _branch: string, change: (held: typeof lease) => unknown) => {
    if (taken.byOther) throw new LeaseTaken();
    return change(lease);
  };
  return { LeaseTaken, withLease };
});

import { useReadyBuild } from './use-ready-build';

const old = { rev: 1, buildId: 'old', doc: { globals: {}, entities: {} } } as unknown as DesignSnapshot;
const next = { ...old, rev: 2, buildId: 'new' };
const answered = { ...next, rev: 3 };
const none = { carried: [], renamed: [], needsChoice: [], conflicts: [], dropped: [] };
const report = { ...none, conflicts: [{ key: 'speed@global', mine: 1, builder: 2 }] };
const jobs = [{ id: 'j', branchId: 'main', state: 'done', updatedAt: '2027-01-02T00:00:00Z' }] as never;
const adopted = { gameId: 'g', branch: 'main', snapshot: answered };

const own = { sessionId: 'editor', token: 3 };
const editor = { saved: 'saved', readOnly: false, lease: own };
const props = {
  ...{ gameId: 'g', branch: 'main', jobBranch: 'main', asks: true, activeSnapshot: old, jobs, setAdopted: vi.fn() },
  editing: { current: { getState: () => editor } } as never,
  isStarting: false,
};
const open = (changes: Partial<Parameters<typeof useReadyBuild>[0]> = {}) => {
  const hook = renderHook((now: typeof changes) => useReadyBuild({ ...props, ...now }), { initialProps: changes });
  return { setAdopted: props.setAdopted, ...hook };
};
const pick = [{ key: 'speed@global', choice: 'use_builder' as const }];

beforeEach(() => {
  vi.resetAllMocks();
  taken.byOther = false;
  Object.assign(editor, { saved: 'saved', readOnly: false });
  api.getDesignSnapshot.mockResolvedValueOnce(next).mockResolvedValue(answered);
  api.getOptionalReapply.mockResolvedValue({ available: true, value: report });
  api.submitReapply.mockResolvedValue({ rev: 3 });
});

it('asks the maker first, sends the pick with the lease of the editor and then opens the build', async () => {
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild?.report).toEqual(report));
  expect(setAdopted).not.toHaveBeenCalled();
  await act(() => result.current.confirmBuild(pick));
  expect(api.submitReapply).toHaveBeenCalledWith('g', 'main', 'new', own, pick);
  expect(setAdopted).toHaveBeenCalledWith(adopted);
  expect(result.current.pendingBuild).toBeUndefined();
});

it('asks again when the page changed before the answer came', async () => {
  let answer: (value: DesignSnapshot) => void = () => undefined;
  api.getDesignSnapshot.mockReset();
  api.getDesignSnapshot.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue(next);
  const { result, rerender } = open();
  rerender({ activeSnapshot: { ...old, rev: 2 } });
  answer(next);
  await waitFor(() => expect(result.current.pendingBuild?.report).toEqual(report));
});

it('opens the build when a change made meanwhile left nothing to choose', async () => {
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  api.submitReapply.mockRejectedValue(new ApiError(409, { error: 'answer_conflict' }));
  api.getOptionalReapply.mockResolvedValue({ available: true, value: none });
  await act(() => result.current.confirmBuild(pick));
  expect(setAdopted).toHaveBeenCalledWith(adopted);
});

it('opens the build and keeps the question when somebody else is editing', async () => {
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  taken.byOther = true;
  editor.readOnly = true;
  await act(() => result.current.confirmBuild(pick));
  expect(api.submitReapply).not.toHaveBeenCalled();
  expect(setAdopted).toHaveBeenCalledWith(adopted);
  expect(result.current.pendingBuild).toBeUndefined();
});

it('keeps the card when only a part of the answers got through', async () => {
  const both = { ...report, conflicts: [...report.conflicts, { key: 'jump@global', mine: 3, builder: 4 }] };
  api.getOptionalReapply.mockResolvedValueOnce({ available: true, value: both });
  const { result, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild?.report.conflicts).toHaveLength(2));
  api.submitReapply.mockRejectedValue(new ApiError(409, { headRev: 4 }));
  await act(() => expect(result.current.confirmBuild(pick)).rejects.toThrow());
  expect(result.current.pendingBuild?.report).toEqual(report);
  expect(setAdopted).not.toHaveBeenCalled();
});

it('asks once when the build landed while the maker was away, and only in the editor', async () => {
  api.getDesignSnapshot.mockReset();
  api.getDesignSnapshot.mockResolvedValue(next);
  const here = { activeSnapshot: next, jobs: [] };
  const { result, rerender } = open({ ...here, asks: false });
  expect(api.getOptionalReapply).not.toHaveBeenCalled();
  rerender(here);
  await waitFor(() => expect(result.current.pendingBuild?.report).toEqual(report));
  rerender({ ...here, activeSnapshot: { ...next, rev: 9 } });
  expect(api.getOptionalReapply).toHaveBeenCalledTimes(1);
});

it('takes the card of a build away when a newer one needs no answer', async () => {
  const { result, rerender, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  const newest = { ...next, buildId: 'newest' };
  api.getDesignSnapshot.mockResolvedValue(newest);
  api.getOptionalReapply.mockResolvedValue({ available: true, value: none });
  rerender({ jobs: [{ id: 'k', branchId: 'main', state: 'done', updatedAt: '2027-01-02T01:00:00Z' }] as never });
  await waitFor(() => expect(setAdopted).toHaveBeenCalledWith({ ...adopted, snapshot: newest }));
  expect(result.current.pendingBuild).toBeUndefined();
});

it('takes a new lease when the one of the editor has lapsed', async () => {
  const { result } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  api.submitReapply.mockRejectedValueOnce(new ApiError(423, { holder: 'other-session' }));
  await act(() => result.current.confirmBuild(pick));
  expect(api.submitReapply).toHaveBeenLastCalledWith('g', 'main', 'new', lease, pick);
  expect(result.current.pendingBuild).toBeUndefined();
});

it('waits for the edits that the editor still has to save', async () => {
  const { result } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  editor.saved = 'retrying';
  const confirmed = act(() => result.current.confirmBuild(pick));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(api.submitReapply).not.toHaveBeenCalled();
  editor.saved = 'saved';
  await confirmed;
  expect(api.submitReapply).toHaveBeenCalledWith('g', 'main', 'new', own, pick);
});

it('waits for an editor that is on its way, and takes a lease of its own without one', async () => {
  const { result, rerender } = open({ editing: { current: undefined }, isStarting: true });
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  const confirmed = result.current.confirmBuild(pick);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(api.submitReapply).not.toHaveBeenCalled();
  rerender({ editing: { current: undefined }, isStarting: false });
  await act(() => confirmed);
  expect(api.submitReapply).toHaveBeenCalledWith('g', 'main', 'new', lease, pick);
});

it('opens the build in Play when its maker leaves the editor without an answer, and asks when they come back', async () => {
  api.getDesignSnapshot.mockReset();
  api.getDesignSnapshot.mockResolvedValue(next);
  const { result, rerender, setAdopted } = open();
  await waitFor(() => expect(result.current.pendingBuild).toBeDefined());
  rerender({ asks: false });
  await waitFor(() => expect(setAdopted).toHaveBeenCalledWith({ ...adopted, snapshot: next }));
  expect(result.current.pendingBuild).toBeUndefined();
  rerender({ activeSnapshot: next });
  await waitFor(() => expect(result.current.pendingBuild?.report).toEqual(report));
});

it.each([
  ['somebody who plays', false],
  ['a maker whose changes can not be compared', true],
])('opens the build at once for %s', async (_who, asks) => {
  api.getOptionalReapply.mockRejectedValue(new ApiError(422, { error: 'build_manifest_invalid' }));
  const { result, setAdopted } = open({ asks });
  await waitFor(() => expect(setAdopted).toHaveBeenCalledWith({ ...adopted, snapshot: next }));
  expect(result.current.pendingBuild).toBeUndefined();
  expect(api.getOptionalReapply).toHaveBeenCalledTimes(asks ? 1 : 0);
});
