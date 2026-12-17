import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { buildChatJob } from './test-fixtures';
import { useJobTicketViews } from './JobTicketViews';

const auth = vi.hoisted(() => ({ userId: 'viewer', sessionId: 'session-1' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: auth.userId }, session: { id: auth.sessionId } } }),
}));
vi.mock('../worker-builds/ConversationReviews', () => ({
  ConversationReviews: () => (
    <label>
      Reviews
      <input aria-label="Draft review" />
    </label>
  ),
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

it('hides cached editor progress when the chat reopens until access is checked again', async () => {
  let reads = 0;
  let rejectRead!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    rejectRead = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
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
    vi.fn(async () => (++reads === 1 ? first : Response.json({}, { status: 403 }))),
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
    vi.fn(async () => (++reads === 1 ? Response.json(data) : pending)),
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
      if (!String(url).includes('/workflow')) return Response.json({ timeline: [] });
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

it('rechecks Reviews when chat reopens during a pending review access check', async () => {
  let reads = 0;
  let finishFirst!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    finishFirst = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) return ++reads === 1 ? first : Response.json({}, { status: 403 });
      return Response.json(path.includes('/workflow') ? { workflow: null } : { timeline: [] });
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
  fireEvent.click(await screen.findByRole('button', { name: 'Reviews' }));
  await waitFor(() => expect(reads).toBe(1));
  view.rerender(show(false));
  view.rerender(show(true));
  expect(await screen.findByText('Could not load these reviews.')).toBeVisible();
  finishFirst(Response.json({ messages: [] }));
  expect(screen.queryByLabelText('Draft review')).toBeNull();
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
          : { timeline: [] },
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

it('shows a filed request’s words and keeps the review draft across view switches', async () => {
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
          : { timeline: [] },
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
  fireEvent.click(screen.getByRole('button', { name: 'Reviews' }));
  expect(await screen.findByLabelText('Draft review')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Draft review'), { target: { value: 'Keep this' } });
  fireEvent.click(screen.getByRole('button', { name: 'Back to ticket' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reviews' }));
  await waitFor(() => expect(screen.getByLabelText('Draft review')).toBeVisible());
  expect(screen.getByLabelText('Draft review')).toHaveValue('Keep this');
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('Message thread')).toBeVisible();
});

it.each([
  { status: 403, error: 'forbidden' },
  { status: 503, error: 'ticket_scope_unavailable' },
])('hides cached reviews when the fresh scope returns $error', async ({ status, error }) => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) return pending;
      return Response.json(path.includes('/workflow') ? { workflow: null } : { timeline: [] });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  render(
    <QueryClientProvider client={client}>
      <Example />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reviews' }));
  expect(screen.queryByLabelText('Draft review')).toBeNull();
  finish(Response.json({ error }, { status }));
  expect(await screen.findByText('Could not load these reviews.')).toBeVisible();
  expect(screen.queryByLabelText('Draft review')).toBeNull();
});

it('hides a retained review draft while reopening is checked and after access is revoked', async () => {
  let reads = 0;
  let rejectRead!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    rejectRead = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) return ++reads === 1 ? Response.json({ messages: [] }) : pending;
      return Response.json(path.includes('/workflow') ? { workflow: null } : { timeline: [] });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Example />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reviews' }));
  const draft = await screen.findByLabelText('Draft review');
  fireEvent.change(draft, { target: { value: 'Private draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Back to ticket' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reviews' }));
  expect(draft).not.toBeVisible();
  rejectRead(Response.json({ error: 'forbidden' }, { status: 403 }));
  expect(await screen.findByText('Could not load these reviews.')).toBeVisible();
  expect(draft).not.toBeVisible();
});
