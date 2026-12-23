import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TicketWorkflow } from './TicketWorkflow';
import { useTaskRead, useTaskWorkflow } from './useTaskReads';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The part and its reads, as the task's details join them. */
function Workflow({ creatorId = 'owner' }: { creatorId?: string }) {
  return <TicketWorkflow {...useTaskWorkflow(useTaskRead({ gameId: 'game', ticket: '12' }, creatorId))} />;
}

function view(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <Workflow />
    </QueryClientProvider>,
  );
}

/** A workflow whose second stage carries a name to look for. */
const workflowOf = (name: string) => ({
  workflow: {
    title: 'Forest road',
    interpretation: null,
    stages: ['mock', name].map((id) => ({ id, lane: 'request', needs: [], kind: 'work', status: 'running', round: 1 })),
  },
});

it('keeps the timeline available when workflow fails, then retries it', async () => {
  let attempts = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/workflow')) {
        attempts += 1;
        return attempts === 1
          ? Response.json({ error: 'workflow_unavailable' }, { status: 503 })
          : Response.json(workflowOf('prototype'));
      }
      return Response.json({
        timeline: [{ at: '2026-12-16T10:00:00Z', kind: 'round_started', label: 'Started', quote: null }],
      });
    }),
  );
  view(new QueryClient());
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(await screen.findByText('Started')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry workflow' }));
  expect(await screen.findByText('Prototype')).toBeVisible();
  expect(screen.queryByText('Could not load workflow progress.')).toBeNull();
});

// Kevin 2026-12-22: stages belong in a task only when it has a workflow; its timeline always does.
it('says nothing about a workflow the task does not have', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/workflow')
          ? { workflow: null }
          : { timeline: [{ at: '2026-12-16T10:00:00Z', kind: 'pr_opened', label: null, quote: null }] },
      ),
    ),
  );
  view(new QueryClient());
  expect(await screen.findByRole('listitem')).toHaveTextContent('Build opened');
  expect(screen.getByRole('region', { name: 'Task timeline' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Workflow stages' })).toBeNull();
  expect(screen.queryByText(/workflow/iu)).toBeNull();
});

it('leaves the timeline out until something has happened', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(String(url).includes('/workflow') ? { workflow: null } : { timeline: [] }),
    ),
  );
  view(new QueryClient());
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Task timeline' })).toBeNull());
});

it('bolds the stage a timeline event names, as the board does, in a flat well', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/workflow')
          ? { workflow: null }
          : {
              timeline: [
                { at: '2026-12-16T12:36:00Z', kind: 'round_started', label: 'Prototype approved', quote: null },
                { at: '2026-12-16T12:40:00Z', kind: 'round_started', label: 'Prototypes queued', quote: null },
              ],
            },
      ),
    ),
  );
  view(new QueryClient());
  const stage = await screen.findByText('Prototype');
  expect(stage.tagName).toBe('B');
  expect(stage.parentElement).toHaveTextContent('Prototype approved');
  expect(screen.getByText('Prototypes queued').querySelector('b')).toBeNull();
  expect(stage.closest('ol')).toHaveClass('well', 'timeline');
});

// A task often runs for days: clock times alone would read out of order.
it('shows the time of an event from today and the day of an older one', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 12) });
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).toISOString();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/workflow')
          ? { workflow: null }
          : {
              timeline: [
                { at: at(20, 19), kind: 'round_started', label: 'Mock started', quote: null },
                { at: at(22, 9), kind: 'round_started', label: 'Mock approved', quote: null },
              ],
            },
      ),
    ),
  );
  view(new QueryClient());
  await screen.findByText('approved');
  const times = screen.getAllByRole('listitem').map((item) => item.querySelector('time')?.textContent);
  expect(times).toEqual(['09:05', expect.stringMatching(/20/u)]);
  expect(times[1]).not.toContain(':');
});

it('shows the newest event first, with the creator’s own words quoted', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/workflow')
          ? { workflow: null }
          : {
              timeline: [
                { at: '2026-11-17T09:00:00Z', kind: 'round_started', label: null, quote: null },
                {
                  at: '2026-11-17T10:00:00Z',
                  kind: 'creator_verdict',
                  label: 'Needs changes',
                  quote: 'trailers should loop',
                },
              ],
            },
      ),
    ),
  );
  view(new QueryClient());
  expect((await screen.findByText('trailers should loop')).tagName).toBe('BLOCKQUOTE');
  expect(screen.getAllByRole('listitem').map((item) => item.querySelector('span')?.textContent)).toEqual([
    'Needs changes',
    'Round started',
  ]);
});

it('never displays a prior visit’s workflow or timeline before a fresh scope check', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let firstVisit = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (!firstVisit) return (await pending).clone();
      return Response.json(
        String(url).includes('/workflow')
          ? workflowOf('private_plan')
          : { timeline: [{ at: '2026-12-16', kind: 'closed', label: 'Private activity', quote: null }] },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const first = view(client);
  expect(await screen.findByText('Private plan')).toBeVisible();
  expect(await screen.findByText('Private activity')).toBeVisible();
  first.unmount();
  firstVisit = false;
  view(client);
  expect(screen.queryByText('Private plan')).not.toBeInTheDocument();
  expect(screen.queryByText('Private activity')).not.toBeInTheDocument();
  finish(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(screen.queryByText('Private plan')).not.toBeInTheDocument();
  expect(screen.queryByText('Private activity')).not.toBeInTheDocument();
});

it('cancels in-flight reads before reopening so stale authorization cannot be reused', async () => {
  const signals: AbortSignal[] = [];
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/auth/')) return Promise.resolve(Response.json(null));
      calls += 1;
      if (calls > 2) return Promise.resolve(Response.json({ error: 'forbidden' }, { status: 403 }));
      const signal = init!.signal!;
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = view(client);
  await waitFor(() => expect(signals).toHaveLength(2));
  first.unmount();
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  view(client);
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(calls).toBe(4);
});

it('isolates fresh checks when two views of the same task coexist', async () => {
  const signals: AbortSignal[] = [];
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/auth/')) return Promise.resolve(Response.json(null));
      calls += 1;
      if (calls > 4) return Promise.resolve(Response.json({ error: 'forbidden' }, { status: 403 }));
      const signal = init!.signal!;
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const both = (first: boolean) => (
    <QueryClientProvider client={client}>
      {first && <Workflow key="first" />}
      <Workflow key="second" />
    </QueryClientProvider>
  );
  const rendered = render(both(true));
  await waitFor(() => expect(calls).toBe(4));
  rendered.rerender(both(false));
  expect(signals.filter((signal) => signal.aborted)).toHaveLength(2);
  rendered.rerender(both(true));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(calls).toBe(6);
});

it('hides a cached creator’s data while that same mounted view rechecks access', async () => {
  let principal = 'owner';
  let ownerReads = 0;
  let rejectOwner!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    rejectOwner = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/auth/')) return Response.json(null);
      if (principal === 'owner' && ++ownerReads > 2) return (await pending).clone();
      return Response.json(
        String(url).includes('/workflow')
          ? workflowOf(principal === 'owner' ? 'private_plan' : 'other_plan')
          : { timeline: [] },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const show = (creatorId: string) => (
    <QueryClientProvider client={client}>
      <Workflow creatorId={creatorId} />
    </QueryClientProvider>
  );
  const rendered = render(show('owner'));
  expect(await screen.findByText('Private plan')).toBeVisible();
  principal = 'other';
  rendered.rerender(show('other'));
  expect(await screen.findByText('Other plan')).toBeVisible();
  principal = 'owner';
  rendered.rerender(show('owner'));
  expect(screen.queryByText('Private plan')).toBeNull();
  rejectOwner(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(screen.queryByText('Private plan')).toBeNull();
});

it('keeps what it already read when the connection drops, and drops it when the read is refused', async () => {
  let answer = () => Promise.resolve(Response.json(workflowOf('prototype')));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('/workflow') ? answer() : Response.json({ timeline: [] }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  view(client);
  expect(await screen.findByText('Prototype')).toBeVisible();
  answer = () => Promise.reject(new TypeError('Failed to fetch'));
  await client.refetchQueries({ queryKey: ['task-workflow'] });
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(screen.getByText('Prototype')).toBeVisible();
  answer = () => Promise.resolve(Response.json({ error: 'forbidden' }, { status: 403 }));
  await client.refetchQueries({ queryKey: ['task-workflow'] });
  await waitFor(() => expect(screen.queryByText('Prototype')).toBeNull());
});
