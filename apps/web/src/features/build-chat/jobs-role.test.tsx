import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useMyJobs } from './jobs';
import { buildChatJob } from './test-fixtures';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' }, session: { id: 'session' } } }),
}));
vi.mock('../../routes/admin/api', () => ({
  useAdminMe: () => ({ attested: true, data: { capability: 'creator', platformRole: 'none' } }),
}));

it('hides cached jobs and games when access is disabled', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const job = buildChatJob();
  client.setQueryData(['build-chat', 'jobs', 'creator', 'session'], {
    jobs: [job],
    games: [{ id: 'game', ownerId: 'creator' }],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ enabled }) => useMyJobs(enabled), {
    initialProps: { enabled: true },
    wrapper,
  });
  expect(result.current.jobs).toEqual([job]);
  rerender({ enabled: false });
  expect(result.current.jobs).toEqual([]);
  expect(result.current.games).toEqual([]);
  expect(result.current.data).toBeUndefined();
});
