import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useEditConversation } from './useEditConversation';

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
