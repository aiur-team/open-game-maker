import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TicketWorkflow } from './TicketWorkflow';

// The ticket's own model picker has its own tests (energy/TicketModel.test.tsx); these count workflow reads only.
vi.mock('../energy/TicketModel', () => ({ TicketModel: () => null }));
// So does the stills feed (VisualUpdates.test.tsx).
vi.mock('./VisualUpdates', () => ({ VisualUpdates: ({ path }: { path: string }) => <p>Stills from {path}</p> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function view(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <TicketWorkflow gameId="game" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
}

it('ends with the ticket’s stills, read with the same Activity scope as the workflow', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(String(url).includes('/workflow') ? { workflow: null } : { timeline: [] }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketWorkflow gameId="game" ticket="12" creatorId="owner" activity />
    </QueryClientProvider>,
  );
  const stills = screen.getByText('Stills from /games/game/tickets/12/stills?activity=1');
  expect(screen.getByRole('region', { name: 'Ticket timeline' }).nextElementSibling).toBe(stills);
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
          : Response.json({ workflow: null });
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
  expect(await screen.findByText('No workflow is available for this ticket yet.')).toBeVisible();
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

it('never displays a prior visit’s workflow or timeline before a fresh scope check', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let firstVisit = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (!firstVisit) return pending;
      return Response.json(
        String(url).includes('/workflow')
          ? { workflow: { title: 'Private', interpretation: null, stages: [] } }
          : { timeline: [{ at: '2026-12-16', kind: 'closed', label: 'Private activity', quote: null }] },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const first = view(client);
  expect(await screen.findByText('Private')).toBeVisible();
  expect(await screen.findByText('Private activity')).toBeVisible();
  first.unmount();
  firstVisit = false;
  view(client);
  expect(screen.queryByText('Private')).not.toBeInTheDocument();
  expect(screen.queryByText('Private activity')).not.toBeInTheDocument();
  finish(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(screen.queryByText('Private')).not.toBeInTheDocument();
  expect(screen.queryByText('Private activity')).not.toBeInTheDocument();
});

it('cancels in-flight reads before reopening so stale authorization cannot be reused', async () => {
  const signals: AbortSignal[] = [];
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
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

it('isolates fresh checks when two views of the same ticket coexist', async () => {
  const signals: AbortSignal[] = [];
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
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
      {first && <TicketWorkflow key="first" gameId="game" ticket="12" creatorId="owner" />}
      <TicketWorkflow key="second" gameId="game" ticket="12" creatorId="owner" />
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
      const workflow = String(url).includes('/workflow');
      if (principal === 'owner' && ++ownerReads > 2) return pending;
      return Response.json(
        workflow
          ? {
              workflow: {
                title: principal === 'owner' ? 'Private owner request' : 'Other request',
                interpretation: null,
                stages: [],
              },
            }
          : { timeline: [] },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const show = (creatorId: string) => (
    <QueryClientProvider client={client}>
      <TicketWorkflow gameId="game" ticket="12" creatorId={creatorId} />
    </QueryClientProvider>
  );
  const rendered = render(show('owner'));
  expect(await screen.findByText('Private owner request')).toBeVisible();
  principal = 'other';
  rendered.rerender(show('other'));
  expect(await screen.findByText('Other request')).toBeVisible();
  principal = 'owner';
  rendered.rerender(show('owner'));
  expect(screen.queryByText('Private owner request')).toBeNull();
  rejectOwner(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(screen.queryByText('Private owner request')).toBeNull();
});
