import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTaskDetail, useTaskRead } from './useTaskReads';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const loaded = () => Response.json({ title: 'Fix door angles', status: 'working', media: [], timeline: [] });
const refused = () => Response.json({ error: 'forbidden' }, { status: 403 });
const dropped = () => {
  throw new TypeError('Failed to fetch');
};
let answer: () => Response | Promise<Response>;
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answer()),
  );
});
afterEach(() => vi.unstubAllGlobals());

function open() {
  const view = renderHook(({ ticket }) => useTaskDetail(useTaskRead({ gameId: 'g', ticket }, 'owner')), {
    initialProps: { ticket: '12' },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const shown = () => ({ title: view.result.current.data?.title, failed: view.result.current.failed });
  return {
    shown,
    openTask: (ticket: string) => view.rerender({ ticket }),
    async poll(next: typeof answer) {
      answer = next;
      await act(() => client.refetchQueries({ queryKey: ['task-detail'] }));
    },
  };
}

// The phone in a tunnel keeps the task it is reading.
it('keeps what it read when the connection drops', async () => {
  answer = loaded;
  const task = open();
  await waitFor(() => expect(task.shown()).toEqual({ title: 'Fix door angles', failed: false }));
  await task.poll(dropped);
  expect(task.shown()).toEqual({ title: 'Fix door angles', failed: true });
});

// The query keeps the data of its last good read and only its newest error, so a drop after a refusal looked like a
// plain drop and brought the refused task back on screen.
it('keeps a refused task hidden when the connection drops after it, until a read is allowed again', async () => {
  answer = loaded;
  const task = open();
  await waitFor(() => expect(task.shown().title).toBe('Fix door angles'));
  await task.poll(refused);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
  await task.poll(dropped);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
  await task.poll(loaded);
  expect(task.shown()).toEqual({ title: 'Fix door angles', failed: false });
});

it('does not carry one task’s refusal to the next', async () => {
  answer = refused;
  const task = open();
  await waitFor(() => expect(task.shown().failed).toBe(true));
  answer = () => new Promise(() => {});
  task.openTask('13');
  expect(task.shown()).toEqual({ title: undefined, failed: false });
});
