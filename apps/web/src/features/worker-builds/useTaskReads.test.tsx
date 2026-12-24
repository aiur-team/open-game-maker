import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTaskDetail, useTaskRead } from './useTaskReads';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const loaded = () => Response.json({ title: 'Fix door angles', status: 'working', media: [], timeline: [] });
const refused = () => Response.json({ error: 'forbidden' }, { status: 403 });
const signInMissing = () => Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
const restarting = () => new Response('', { status: 502 });
const tooMany = () => new Response('', { status: 429 });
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
      await act(async () => {
        await client.refetchQueries({ queryKey: ['task-detail'] });
        // The hook hears about the answer a timer later.
        await new Promise((resolve) => setTimeout(resolve));
      });
    },
  };
}

// The phone in a tunnel keeps the task it is reading, and so does everyone while the API restarts for a deploy (#3825).
it.each([
  ['the connection drops', dropped],
  ['the server restarts', restarting],
  ['it asked too often', tooMany],
])('keeps what it read when %s', async (_when, away) => {
  answer = loaded;
  const task = open();
  await waitFor(() => expect(task.shown()).toEqual({ title: 'Fix door angles', failed: false }));
  await task.poll(away);
  expect(task.shown()).toEqual({ title: 'Fix door angles', failed: true });
});

// The query keeps the data of its last good read and only its newest error, so a drop after a refusal looked like a
// plain drop and brought the refused task back on screen.
it('keeps a refused task hidden when nothing answers after it, until a read is allowed again', async () => {
  answer = loaded;
  const task = open();
  await waitFor(() => expect(task.shown().title).toBe('Fix door angles'));
  await task.poll(refused);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
  await task.poll(dropped);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
  await task.poll(restarting);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
  await task.poll(loaded);
  expect(task.shown()).toEqual({ title: 'Fix door angles', failed: false });
});

// The same person confirms a missing sign-in in the chat, so their task stays. It is no way back to a refused one.
it('keeps what it read while a sign-in is missing, unless the read was refused before', async () => {
  answer = loaded;
  const task = open();
  await waitFor(() => expect(task.shown().title).toBe('Fix door angles'));
  await task.poll(signInMissing);
  expect(task.shown()).toEqual({ title: 'Fix door angles', failed: true });
  await task.poll(refused);
  await task.poll(signInMissing);
  expect(task.shown()).toEqual({ title: undefined, failed: true });
});

it('does not carry one task’s refusal to the next', async () => {
  answer = refused;
  const task = open();
  await waitFor(() => expect(task.shown().failed).toBe(true));
  answer = () => new Promise(() => {});
  task.openTask('13');
  expect(task.shown()).toEqual({ title: undefined, failed: false });
});
