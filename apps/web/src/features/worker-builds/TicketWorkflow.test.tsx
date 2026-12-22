import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

/** An answer the test holds back, to see what the tab shows until it comes. */
function heldBack() {
  let answer!: (response: Response) => void;
  const answered = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  return { answered, answer };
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
  const { answered, answer } = heldBack();
  let attempts = 0;
  let timeline = [{ at: '2026-12-16T10:00:00Z', kind: 'round_started', label: 'Started', quote: null }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/workflow')) {
        attempts += 1;
        return attempts === 1 ? Response.json({ error: 'workflow_unavailable' }, { status: 503 }) : answered;
      }
      return Response.json({ timeline });
    }),
  );
  const client = new QueryClient();
  view(client);
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  expect(await screen.findByText('Started')).toBeVisible();
  expect(screen.queryByText('Loading workflow…')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry workflow' }));
  // The error is gone and the answer is not here yet, so its place would otherwise be empty.
  expect(await screen.findByText('Loading workflow…')).toBeVisible();
  answer(Response.json({ workflow: null }));
  expect(await screen.findByText('No workflow is available for this ticket yet.')).toBeVisible();
  // aiur is on here: a ticket it has no workflow for keeps this note, and its detail may not exist (#3661).
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/detail'))).toEqual([]);
  // aiur records every step itself, so here an empty history does mean no activity.
  timeline = [];
  await act(() => client.refetchQueries({ queryKey: ['ticket-workflow-timeline'] }));
  expect(await screen.findByText('No activity yet.')).toBeVisible();
});

// #3661: aiur is switched off on purpose and the label queue has no workflow, so the ticket's own detail names the task.
const ownDetail = (plan: object, title = 'First playable: light five fireflies') => ({
  ticket: 12,
  title,
  status: 'parked',
  progress: { items: [] },
  mediaPending: 0,
  timeline: [],
  plan,
});
const whileOff = (detail: () => Response | Promise<Response>) =>
  vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).includes('/workflow')) return Response.json({ workflow: null, source: 'off' });
    if (String(url).includes('/timeline')) return Response.json({ timeline: [] });
    return detail();
  });

it('shows what a task asks for and where it stands while aiur is off, with no error', async () => {
  const plan = {
    included: ['One forest clearing', 'Five fireflies to light'],
    excluded: ['A second level'],
    acceptance: ['All five fireflies light up'],
  };
  vi.stubGlobal(
    'fetch',
    whileOff(() => Response.json(ownDetail(plan))),
  );
  view(new QueryClient());
  expect(await screen.findByText('First playable: light five fireflies')).toBeVisible();
  expect(screen.getByText('Parked')).toBeVisible();
  const lines = (name: string) =>
    within(screen.getByRole('region', { name }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
  expect(lines('Scope')).toEqual(plan.included);
  expect(lines('Not included')).toEqual(plan.excluded);
  expect(lines('Done when')).toEqual(plan.acceptance);
  expect(screen.queryByText('Loading workflow…')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
});

it('leaves the timeline out while aiur is off until something is recorded', async () => {
  // OGM notes a start or a finish when it reads the ticket, so this one ran and stopped with no history.
  const stopped = { ...ownDetail({ included: [], excluded: [], acceptance: [] }), status: 'error' };
  const answer = whileOff(() => Response.json(stopped));
  let timeline = () => Response.json({ error: 'ticket_detail_unavailable' }, { status: 503 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => (String(url).includes('/timeline') ? timeline() : answer(url))),
  );
  const client = new QueryClient();
  const readAgain = () => act(() => client.refetchQueries({ queryKey: ['ticket-workflow-timeline'] }));
  view(client);
  expect(await screen.findByText('Stopped')).toBeVisible();
  // A read that really failed still says so.
  expect(await screen.findByText('Could not load the ticket timeline.')).toBeVisible();
  timeline = () => Response.json({ timeline: [] });
  await readAgain();
  expect(await screen.findByText('No activity yet.')).not.toBeVisible();
  timeline = () =>
    Response.json({ timeline: [{ at: '2026-12-22T02:30:00Z', kind: 'closed', label: 'Closed', quote: null }] });
  await readAgain();
  expect(await screen.findByText('Closed')).toBeVisible();
});

it('says a typed request once, though it is also its own scope and acceptance', async () => {
  const text = 'Make the fireflies brighter';
  vi.stubGlobal(
    'fetch',
    whileOff(() => Response.json(ownDetail({ included: [text], excluded: [], acceptance: [text] }, text))),
  );
  view(new QueryClient());
  expect(await screen.findByText('Parked')).toBeVisible();
  expect(screen.getAllByText(text)).toHaveLength(1);
  expect(screen.queryByRole('heading', { name: /Scope|Not included|Done when/ })).toBeNull();
});

it('reports a task it could not read, then retries it', async () => {
  const { answered, answer } = heldBack();
  let attempts = 0;
  vi.stubGlobal(
    'fetch',
    whileOff(() =>
      ++attempts === 1 ? Response.json({ error: 'ticket_detail_unavailable' }, { status: 503 }) : answered,
    ),
  );
  view(new QueryClient());
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this ticket.');
  expect(screen.queryByText('Loading workflow…')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry ticket' }));
  expect(await screen.findByText('Loading workflow…')).toBeVisible();
  answer(Response.json({ ...ownDetail({ included: [], excluded: [], acceptance: [] }), status: 'unknown' }));
  expect(await screen.findByText('First playable: light five fireflies')).toBeVisible();
  // The API sends this rather than guess when it reads the ticket and not its labels; Build order says the same.
  expect(screen.getByText('Status unknown')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says it is loading, not nothing, while the connection is lost before the task is read', async () => {
  const answer = whileOff(() => Response.json(ownDetail({ included: [], excluded: [], acceptance: [] })));
  let drops = 1;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      // The workflow is read again on reconnecting, and that one gets through.
      if (String(url).includes('/workflow') && drops-- > 0) onlineManager.setOnline(false);
      return answer(url);
    }),
  );
  const client = new QueryClient();
  try {
    view(client);
    const task = () => client.getQueryCache().find({ queryKey: ['ticket-workflow-task'], exact: false });
    await waitFor(() => expect(task()?.state.fetchStatus).toBe('paused'));
    expect(screen.getByText('Loading workflow…')).toBeVisible();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  expect(await screen.findByText('First playable: light five fireflies')).toBeVisible();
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
