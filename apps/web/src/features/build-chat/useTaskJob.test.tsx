import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { buildChatJob } from './test-fixtures';
import { taskJob, useTaskJob } from './useTaskJob';

const state = vi.hoisted(() => ({
  signedIn: true,
  checked: true,
  loading: false,
  jobs: [] as import('@ogm/contracts').MemberJob[],
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: state.signedIn ? { user: { id: 'owner' } } : undefined }),
}));
vi.mock('../../routes/admin/api', () => ({ useAdminMe: () => ({ isFetchedAfterMount: state.checked }) }));
vi.mock('./jobs', async (original) => ({
  ...(await original<typeof import('./jobs')>()),
  useMyJobs: () => ({ jobs: state.jobs, isLoading: state.loading }),
}));

const task = { gameId: 'g_1', ticket: '12' };
const job = (id: string, more: Parameters<typeof buildChatJob>[0] = {}) =>
  buildChatJob({ id, gameId: 'g_1', aiurIssueNumber: 12, state: 'done', createdAt: '2026-12-01T00:00:00Z', ...more });

beforeEach(() => Object.assign(state, { signedIn: true, checked: true, loading: false, jobs: [] }));

it('opens the build still running on the task, else its newest', () => {
  const old = job('old');
  const newer = job('newer', { createdAt: '2026-12-02T00:00:00Z' });
  const running = job('running', { state: 'running', createdAt: '2026-11-30T00:00:00Z' });
  expect(taskJob([old, newer], task)?.id).toBe('newer');
  expect(taskJob([old, running, newer], task)?.id).toBe('running');
});

it('never takes the build of another game or of a task with no number yet', () => {
  expect(taskJob([job('other', { gameId: 'g_2' }), job('unfiled', { aiurIssueNumber: null })], task)).toBeUndefined();
  expect(taskJob([job('mine')], undefined)).toBeUndefined();
});

// A message bar swapped after it opens drops the half-written message in it.
it('holds the message bar until it knows whether a build is behind the task', () => {
  state.checked = false;
  const view = renderHook(() => useTaskJob(task));
  expect(view.result.current.ready).toBe(false);
  Object.assign(state, { checked: true, loading: true });
  view.rerender();
  expect(view.result.current.ready).toBe(false);
  Object.assign(state, { loading: false, jobs: [job('mine')] });
  view.rerender();
  expect(view.result.current).toEqual({ job: state.jobs[0], ready: true });
});

it('is ready at once for a caller that has the build, and for a signed-out reader who has none', () => {
  state.checked = false;
  const given = job('given');
  expect(renderHook(() => useTaskJob(task, given)).result.current).toEqual({ job: given, ready: true });
  state.signedIn = false;
  expect(renderHook(() => useTaskJob(task)).result.current).toEqual({ job: undefined, ready: true });
});
