import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { buildChatJob } from './test-fixtures';
import { useJobTicketViews } from './JobTicketViews';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'viewer' } } }) }));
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
});

function Example() {
  const job = buildChatJob({
    plan: { ...buildChatJob().plan, summary: 'Widen the road', scope: { included: ['Widen the road'], excluded: [] } },
  });
  const views = useJobTicketViews(job, true, undefined);
  return (
    <>
      {views.navigation}
      {views.content}
      {views.showChat && <p>Message thread</p>}
    </>
  );
}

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
