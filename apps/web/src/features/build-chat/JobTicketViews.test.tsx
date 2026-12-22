import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { buildChatJob } from './test-fixtures';
import { useJobTicketViews } from './JobTicketViews';

const auth = vi.hoisted(() => ({ userId: 'viewer', sessionId: 'session-1' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: auth.userId }, session: { id: auth.sessionId } } }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  auth.userId = 'viewer';
  auth.sessionId = 'session-1';
});

function Example({ heading = true, visible = true }: { heading?: boolean; visible?: boolean }) {
  const job = buildChatJob({
    plan: { ...buildChatJob().plan, summary: 'Widen the road', scope: { included: ['Widen the road'], excluded: [] } },
  });
  const views = useJobTicketViews(job, heading, undefined, visible);
  return (
    <>
      {views.navigation}
      {views.content}
      {views.showChat && <p>Message thread</p>}
    </>
  );
}

it('shows the filed ticket title and freshly checked workflow progress above editor messages', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        workflow: {
          title: 'Forest',
          interpretation: null,
          stages: [
            { id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 },
            { id: 'build', lane: 'request', needs: [], kind: 'work', status: 'running', round: 1 },
          ],
        },
      }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  expect(screen.getByText('Message thread')).toBeVisible();
  expect(screen.getByText('Add the moonlit door')).toBeVisible();
  expect(await screen.findByRole('progressbar', { name: 'Ticket progress' })).toHaveAttribute('aria-valuenow', '50');
});

it('links the Edit pane header to the ticket’s issue, as the board does, until the ticket is refused', async () => {
  let detail = async () => Response.json({ issueUrl: 'https://github.com/example/game/issues/57' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('/detail') ? detail() : Response.json({ workflow: null }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  const link = () => screen.queryByRole('link', { name: 'Open the issue' });
  await waitFor(() => expect(link()).toHaveAttribute('href', 'https://github.com/example/game/issues/57'));
  const askAgain = async (answer: typeof detail) => {
    detail = answer;
    await act(() => client.refetchQueries({ queryKey: ['ticket-chat-detail'] }));
    // The screen hears of the answer a moment after the request ends.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
  };
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  await askAgain(lost);
  expect(link()).toBeVisible();
  await askAgain(async () => Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(link()).toBeNull();
  await askAgain(lost);
  expect(link()).toBeNull();
});

// #3329: the closed panel editor keeps the chat's composer on the page, so the ticket header must not come with it.
it('keeps the thread, without the ticket header, while the editor chat is closed on the Ticket tab', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ workflow: null })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <Example heading={false} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(show(true));
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  expect(screen.queryByText('Message thread')).toBeNull();
  view.rerender(show(false));
  expect(screen.getByText('Message thread')).toBeVisible();
  expect(screen.queryByText('Add the moonlit door')).toBeNull();
  view.rerender(show(true));
  expect(screen.getByText('Add the moonlit door')).toBeVisible();
  expect(screen.queryByText('Message thread')).toBeNull();
});

/** Workflow reads go to `read`; the header's issue-link detail read answers with no link. */
const workflowReads = (read: () => Promise<Response>) =>
  vi.fn(async (url: RequestInfo | URL) => (String(url).includes('/detail') ? Response.json({}) : read()));

it('hides cached editor progress when the chat reopens until access is checked again', async () => {
  let reads = 0;
  let rejectRead!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    rejectRead = resolve;
  });
  vi.stubGlobal(
    'fetch',
    workflowReads(async () =>
      ++reads === 1
        ? Response.json({
            workflow: {
              stages: [{ id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 }],
            },
          })
        : pending,
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <Example heading={false} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(show(true));
  expect(await screen.findByRole('progressbar', { name: 'Ticket progress' })).toHaveAttribute('aria-valuenow', '100');
  view.rerender(show(false));
  view.rerender(show(true));
  expect(screen.queryByRole('progressbar', { name: 'Ticket progress' })).toBeNull();
  rejectRead(Response.json({ error: 'forbidden' }, { status: 403 }));
  await waitFor(() => expect(reads).toBe(2));
  expect(screen.queryByRole('progressbar', { name: 'Ticket progress' })).toBeNull();
});

it('starts a fresh header check when chat reopens during an earlier pending read', async () => {
  let reads = 0;
  let finishFirst!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    finishFirst = resolve;
  });
  vi.stubGlobal(
    'fetch',
    workflowReads(async () => (++reads === 1 ? first : Response.json({}, { status: 403 }))),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <Example heading={false} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(show(true));
  await waitFor(() => expect(reads).toBe(1));
  view.rerender(show(false));
  view.rerender(show(true));
  await waitFor(() => expect(reads).toBe(2));
  finishFirst(Response.json({ workflow: { stages: [{ status: 'completed' }] } }));
  expect(screen.queryByRole('progressbar', { name: 'Ticket progress' })).toBeNull();
});

it('keeps checked progress visible while a background refresh is in flight', async () => {
  let reads = 0;
  let finishRead!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  const data = {
    workflow: {
      stages: [{ id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 }],
    },
  };
  vi.stubGlobal(
    'fetch',
    workflowReads(async () => (++reads === 1 ? Response.json(data) : pending)),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('progressbar', { name: 'Ticket progress' })).toHaveAttribute('aria-valuenow', '100');
  act(() => void client.invalidateQueries({ queryKey: ['ticket-workflow-header'] }));
  await waitFor(() => expect(reads).toBe(2));
  expect(screen.getByRole('progressbar', { name: 'Ticket progress' })).toBeVisible();
  finishRead(Response.json(data));
});

it('does not reuse checked progress when the login session changes and changes back', async () => {
  let reads = 0;
  const pending = new Promise<Response>(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      ++reads === 1
        ? Response.json({ workflow: { stages: [{ id: 'mock', lane: 'request', status: 'completed' }] } })
        : pending,
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('progressbar', { name: 'Ticket progress' })).toBeVisible();
  auth.sessionId = 'session-2';
  view.rerender(
    <QueryClientProvider client={client}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('progressbar', { name: 'Ticket progress' })).toBeNull();
  auth.sessionId = 'session-1';
  view.rerender(
    <QueryClientProvider client={client}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('progressbar', { name: 'Ticket progress' })).toBeNull();
});

it('checks Ticket access independently when the header request is still in flight', async () => {
  let finishHeader!: (response: Response) => void;
  const header = new Promise<Response>((resolve) => {
    finishHeader = resolve;
  });
  let workflowReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (!String(url).includes('/workflow')) return Response.json({ timeline: [], stills: [], pending: 0 });
      return ++workflowReads === 1 ? header : Response.json({ error: 'forbidden' }, { status: 403 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Example heading={false} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(workflowReads).toBe(1));
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
  finishHeader(Response.json({ workflow: { title: 'Private workflow', stages: [] } }));
  expect(screen.queryByText('Private workflow')).toBeNull();
});

it('rechecks the selected Ticket view when the editor chat reopens', async () => {
  let allowed = true;
  let finishRead!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (!allowed) return pending;
      return Response.json(
        String(url).includes('/workflow')
          ? {
              workflow: {
                title: 'Forest',
                stages: [{ id: 'mock', lane: 'request', kind: 'work', status: 'completed', needs: [], round: 1 }],
              },
            }
          : { timeline: [], stills: [], pending: 0 },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const show = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <Example heading={false} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(show(true));
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  expect(await screen.findByText('Widen the road')).toBeVisible();
  view.rerender(show(false));
  allowed = false;
  view.rerender(show(true));
  expect(screen.queryByText('Widen the road')).toBeNull();
  finishRead(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load workflow progress.')).toBeVisible();
});

// Kevin (#2954 r3): the Edit chat pane has no Reviews control; the board's Ticket tab has none.
it('shows a filed request’s words with no Reviews control', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/workflow')
          ? {
              workflow: {
                title: 'Forest',
                interpretation: null,
                stages: [
                  { id: 'implementation', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 },
                  {
                    id: 'implementation_review',
                    lane: 'request',
                    needs: ['implementation'],
                    kind: 'gate',
                    status: 'waiting',
                    round: 1,
                  },
                ],
              },
            }
          : { timeline: [], stills: [], pending: 0 },
      ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Example />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  expect(await screen.findByText('Widen the road')).toBeVisible();
  expect(screen.queryByText('Message thread')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('Message thread')).toBeVisible();
});
