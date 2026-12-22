import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useEditConversation } from './useEditConversation';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { gameJobsQueryKey } from '../../features/build-chat/jobs';
import { ApiError } from '../../lib/api/client';

const listJobs = vi.hoisted(() => vi.fn());
vi.mock('../../features/editor/api', () => ({ listJobs }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'viewer' } } }) }));

it('requests jobs only for an allowed role, including a read-only creator', async () => {
  listJobs.mockResolvedValue({ jobs: [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { rerender } = renderHook(
    ({ canEdit, canReadJobs }) => useEditConversation('game', 'main', canEdit, canReadJobs),
    {
      initialProps: { canEdit: false, canReadJobs: false },
      wrapper,
    },
  );
  expect(listJobs).not.toHaveBeenCalled();
  rerender({ canEdit: false, canReadJobs: true });
  await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(1));
});

it('keeps only the just-finished ticket while the composer starts a new request', async () => {
  const running = buildChatJob({ id: 'first', gameId: 'game', branchId: 'main', creatorId: 'viewer' });
  const finished = { ...running, state: 'done' as const };
  listJobs.mockResolvedValue({ jobs: [running] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ read }) => useEditConversation('game', 'main', true, read), {
    initialProps: { read: true },
    wrapper,
  });
  const setJobs = (jobs: (typeof running)[]) => {
    const query = client
      .getQueryCache()
      .findAll({ queryKey: gameJobsQueryKey('game') })
      .find((item) => item.isActive());
    client.setQueryData(query!.queryKey, { jobs });
  };
  await waitFor(() => expect(result.current.job?.id).toBe('first'));
  act(() => setJobs([finished]));
  await waitFor(() => expect(result.current.completedJobId).toBe('first'));
  expect(result.current.job).toBeUndefined();
  expect(result.current.ticketJob?.id).toBe('first');

  rerender({ read: false });
  expect(result.current.ticketJob).toBeUndefined();
  listJobs.mockResolvedValue({ jobs: [finished] });
  rerender({ read: true });
  expect(result.current.ticketJob).toBeUndefined();
  await waitFor(() => expect(result.current.jobs.isFetching).toBe(false));

  act(() => setJobs([running]));
  await waitFor(() => expect(result.current.job?.id).toBe('first'));
  act(() => setJobs([finished]));
  await waitFor(() => expect(result.current.ticketJob?.id).toBe('first'));
  act(() => result.current.onAdmitted('next'));
  expect(result.current.ticketJob).toBeUndefined();
  const next = { ...running, id: 'next' };
  act(() => setJobs([finished, next]));
  await waitFor(() => expect(result.current.ticketJob?.id).toBe('next'));
});

it('does not select a different running job while a newly admitted job is still loading', async () => {
  const old = buildChatJob({ id: 'old', gameId: 'game', branchId: 'main', creatorId: 'viewer' });
  listJobs.mockResolvedValue({ jobs: [old] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useEditConversation('game', 'main', true), { wrapper });
  await waitFor(() => expect(result.current.job?.id).toBe('old'));
  act(() => result.current.onAdmitted('new'));
  expect(result.current.admittedJobId).toBe('new');
  expect(result.current.job).toBeUndefined();
  expect(result.current.ticketJob).toBeUndefined();
});

it('reports an unchecked jobs list until its fresh response arrives', async () => {
  const running = buildChatJob({ id: 'existing', gameId: 'game', branchId: 'main', creatorId: 'viewer' });
  let finish!: (value: { jobs: (typeof running)[] }) => void;
  listJobs.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useEditConversation('game', 'main', true), { wrapper });
  expect(result.current.checkingJobs).toBe(true);
  act(() => finish({ jobs: [running] }));
  await waitFor(() => expect(result.current.job?.id).toBe('existing'));
  expect(result.current.checkingJobs).toBe(false);
});

it('keeps the composer waiting while a jobs list that was refused is read again', async () => {
  const running = buildChatJob({ id: 'existing', gameId: 'game', branchId: 'main', creatorId: 'viewer' });
  let finish!: (value: { jobs: (typeof running)[] }) => void;
  listJobs
    .mockRejectedValueOnce(new ApiError(401, { error: 'fresh_sign_in_required' }))
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useEditConversation('game', 'main', true), { wrapper });
  await waitFor(() => expect(result.current.jobsError).toBe('sign_in'));
  act(() => void result.current.jobs.refetch());
  // A message sent before the running task is known would start a second one.
  await waitFor(() => expect(result.current.jobsError).toBe(false));
  expect(result.current.checkingJobs).toBe(true);
  act(() => finish({ jobs: [running] }));
  await waitFor(() => expect(result.current.job?.id).toBe('existing'));
  expect(result.current.checkingJobs).toBe(false);
});

it('asks for the sign-in before starting a task once the jobs list can no longer be read', async () => {
  listJobs
    .mockResolvedValueOnce({ jobs: [] })
    .mockRejectedValueOnce(new ApiError(401, { error: 'fresh_sign_in_required' }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useEditConversation('game', 'main', true), { wrapper });
  await waitFor(() => expect(result.current.checkingJobs).toBe(false));
  expect(result.current.jobsError).toBe(false);
  act(() => void result.current.jobs.refetch());
  // The list is no longer read, so a task started on another device would not show up in it.
  await waitFor(() => expect(result.current.jobsError).toBe('sign_in'));
});

it('waits for a fresh jobs read after edit access is removed and restored', async () => {
  const running = buildChatJob({ id: 'private', gameId: 'game', branchId: 'main', creatorId: 'viewer' });
  let finish!: (value: { jobs: (typeof running)[] }) => void;
  const pending = new Promise<{ jobs: (typeof running)[] }>((resolve) => {
    finish = resolve;
  });
  listJobs.mockResolvedValueOnce({ jobs: [running] }).mockImplementationOnce(() => pending);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ read }) => useEditConversation('game', 'main', true, read), {
    initialProps: { read: true },
    wrapper,
  });
  await waitFor(() => expect(result.current.job?.id).toBe('private'));
  rerender({ read: false });
  rerender({ read: true });
  expect(result.current.job).toBeUndefined();
  expect(result.current.ticketJob).toBeUndefined();
  finish({ jobs: [] });
  await waitFor(() => expect(result.current.jobs.isFetching).toBe(false));
  expect(result.current.job).toBeUndefined();
});
