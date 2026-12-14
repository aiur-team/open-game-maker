import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TicketConversation } from './TicketConversation';

const reader = vi.hoisted(() => ({ push: vi.fn(), dispose: vi.fn() }));
vi.mock('../voice-preferences/reply-reader', () => ({ createReplyReader: () => reader }));

it('baselines existing ticket replies and reads only new identified replies', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ messages: [{ text: 'Old', narrationId: 'old' }], workerUnavailable: false })),
  );
  const view = render(
    <QueryClientProvider client={client}>
      <TicketConversation
        creatorId="owner"
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryData(['ticket-conversation', 'owner', 'game', '12'])).toBeDefined());
  expect(reader.push).not.toHaveBeenCalled();
  act(() =>
    client.setQueryData(['ticket-conversation', 'owner', 'game', '12'], {
      messages: [{ text: 'Old', narrationId: 'old' }, { text: 'User message' }, { text: 'New', narrationId: 'new' }],
      workerUnavailable: false,
    }),
  );
  await waitFor(() =>
    expect(reader.push).toHaveBeenCalledWith(expect.objectContaining({ id: 'ticket:game:12:new', text: 'New' })),
  );
  reader.push.mockClear();
  act(() =>
    client.setQueryData(['ticket-conversation', 'owner', 'game', '12'], { messages: [], workerUnavailable: true }),
  );
  await screen.findByText('Worker updates are unavailable.');
  act(() =>
    client.setQueryData(['ticket-conversation', 'owner', 'game', '12'], {
      messages: [{ text: 'Arrived while offline', narrationId: 'offline' }],
      workerUnavailable: false,
    }),
  );
  await waitFor(() =>
    expect(reader.push).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ticket:game:12:offline', text: 'Arrived while offline' }),
    ),
  );
  view.unmount();
  expect(reader.dispose).toHaveBeenCalled();
  vi.unstubAllGlobals();
});
