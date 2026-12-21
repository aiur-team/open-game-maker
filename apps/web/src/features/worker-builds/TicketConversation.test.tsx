import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { expectNoStandingSoundControl } from '../build-chat/expect-no-sound-control';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { TicketConversation } from './TicketConversation';

vi.mock('./HistoryCommandCard', () => ({ HistoryCommandCard: () => <input aria-label="Review note" /> }));
vi.mock('../../routes/games/useGames', () => ({ useGames: () => ({ data: undefined }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('retries an unconfirmed message with its original ID after reopening', async () => {
  const fetcher = vi.fn(
    async (_url: RequestInfo | URL, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          init?.method === 'POST'
            ? { status: 'sent' }
            : { messages: [{ text: 'Hello', pending: true, id: 'message-1' }] },
        ),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }, { timeout: 30000 }));
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true), {
    timeout: 30000,
  });
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ text: 'Hello', id: 'message-1' });
});

// The conversation sheet is the library dialog, so a glass token change reaches it (core #2423).
it('opens as a library dialog sheet', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () => new Response(JSON.stringify({ messages: [] }), { headers: { 'content-type': 'application/json' } }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('dialog', { name: 'Build' })).toHaveClass('ogm-glass-sheet', 'ogm-dialog');
});

// The review-everywhere board keeps Activity's details in the task row beside the desktop chat.
it('uses the same desktop chat and reveals Activity ticket details from its task row', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1000px)',
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ messages: [{ text: 'Placing tree clusters', id: 'm1' }] }), {
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '41', title: 'Forest road' }}
        modal={(titleId, onCloseDetails) => (
          <>
            <h2 id={titleId}>#41 Forest road</h2>
            <aside aria-label="Ticket details">
              <button type="button" onClick={onCloseDetails}>
                Close ticket details
              </button>
            </aside>
          </>
        )}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole('dialog', { name: /Forest road/ });
  expect(dialog).toHaveClass('ticket-conversation-dialog', 'tkm');
  expect(within(dialog).queryByRole('complementary', { name: 'Ticket details' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: /Forest road/ }));
  expect(within(dialog).getByRole('complementary', { name: 'Ticket details' })).toBeInTheDocument();
  expect(await within(dialog).findByText('Placing tree clusters', {}, { timeout: 30000 })).toBeVisible();
  expect(dialog.querySelector('aiur-composer')).not.toBeNull();
  expect(within(dialog).queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('group', { name: 'Conversation' })).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close ticket details' }));
  expect(within(dialog).queryByRole('complementary', { name: 'Ticket details' })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('.history-desk.tk-scrim')!);
  expect(onClose).toHaveBeenCalled();
});

const composer = async () => {
  const element = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(element.onSend).toBeTypeOf('function'), { timeout: 30000 });
  return element;
};

it('keeps a new draft when retrying an earlier unconfirmed message', async () => {
  let failed = false;
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && !failed) {
      failed = true;
      return new Response('', { status: 502 });
    }
    return new Response(
      JSON.stringify(
        init?.method === 'POST'
          ? { status: 'sent' }
          : { messages: failed ? [{ text: 'First', pending: true, id: 'retry-id' }] : [] },
      ),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('retry-id' as ReturnType<typeof crypto.randomUUID>);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  const input = await composer();
  input.value = 'First';
  await input.send();
  const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 30000 });
  input.value = 'New draft';
  fireEvent.click(retry);
  const posts = () =>
    fetcher.mock.calls.filter(([url, init]) => init?.method === 'POST' && String(url).endsWith('/conversation'));
  await waitFor(() => expect(posts()).toHaveLength(2), { timeout: 30000 });
  expect(JSON.parse(String(posts()[1]![1]?.body))).toEqual({ text: 'First', id: 'retry-id' });
  expect(input.value).toBe('New draft');
});

it('names the main version when sending to a game ticket and displays the worker reply', async () => {
  let sent = false;
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') sent = true;
    return new Response(
      JSON.stringify(
        init?.method === 'POST' ? { status: 'sent' } : { messages: sent ? [{ text: 'Worker reply' }] : [] },
      ),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('heading', { name: 'Build' })).toBeVisible();
  const input = await composer();
  input.value = 'Hello worker';
  await input.send();
  await waitFor(() => expect(screen.getByText('Worker reply')).toBeVisible(), { timeout: 30000 });
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(post?.[0]).toBe('/api/v1/games/game/tickets/12/conversation');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ text: 'Hello worker', id: expect.any(String) });
});

// The creator shows the worker what they mean: the picture uploads to this ticket and its message names the upload, so
// the API can hand the file to the worker with the words (#1417).
it('sends an image to the ticket and shows it in the thread', async () => {
  let sent = false;
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith('/uploads'))
      return new Response(JSON.stringify({ id: 'a_1', kind: 'image', name: 'sky.png', mime: 'image/webp', bytes: 1 }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    if (init?.method === 'POST') sent = true;
    return new Response(
      JSON.stringify(
        init?.method === 'POST'
          ? { status: 'sent' }
          : {
              messages: sent
                ? [{ text: 'Like this', images: [{ name: 'sky.png', id: `sha256:${'a'.repeat(64)}` }] }]
                : [],
            },
      ),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  const input = await composer();
  const attachment = await input.adapters.upload!(new File([new Uint8Array([1])], 'sky.png', { type: 'image/png' }));
  await input.onSend!('Like this', [attachment]);
  expect(await screen.findByRole('img', { name: 'sky.png' }, { timeout: 30000 })).toHaveAttribute(
    'src',
    `/blobs/sha256/${'a'.repeat(64)}`,
  );
  const upload = fetcher.mock.calls.find(([url]) => String(url).endsWith('/uploads'));
  expect(upload?.[0]).toBe('/api/v1/games/game/tickets/12/conversation/uploads');
  const post = fetcher.mock.calls.find(
    ([url, init]) => init?.method === 'POST' && String(url).endsWith('/conversation'),
  );
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ text: 'Like this', attachments: ['a_1'] });
});

it.each([undefined, 'reviews'] as const)('switches conversation tabs from %s', async (initialTab) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      const body = path.includes('/conversation')
        ? { messages: [{ text: 'Chat message' }] }
        : path.includes('/reviews')
          ? {
              reviews: [
                {
                  id: 'r1',
                  ticket: '12',
                  title: 'Past review',
                  notes: 'Done',
                  likes: [],
                  dislikes: [],
                  at: '2026-01-01T00:00:00Z',
                },
              ],
            }
          : path.includes('/commands')
            ? { commands: [] }
            : path.includes('/previews')
              ? { previews: [] }
              : { rounds: [] };
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        creatorId="owner"
        initialTab={initialTab}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  // Messages and Ticket use the UI library's segmented control.
  const sections = screen.getByRole('group', { name: 'Conversation' });
  expect(sections).toHaveClass('ogm-glass-segmented');
  if (initialTab === 'reviews') {
    expect(within(sections).getByRole('button', { name: 'Ticket' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(sections).getByRole('button', { name: 'Messages' }));
  }
  expect(await screen.findByText('Chat message', {}, { timeout: 30000 })).toBeVisible();
  expect(within(sections).getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(sections).getByRole('button', { name: 'Ticket' }));
  fireEvent.click(screen.getByRole('button', { name: /Build/ }));
  expect(await screen.findByText('Ticket timeline')).toBeVisible();
  // Kevin (#2954 r3): "remove reviews". The Ticket tab is the board's, with no Reviews control.
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  expect(screen.queryByText('Chat message')).toBeNull();
  fireEvent.click(within(sections).getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('Chat message')).toBeVisible();
});

it('opens on a review from Activity', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      const body = path.includes('/conversation')
        ? { messages: [] }
        : path.includes('/reviews')
          ? {
              reviews: [
                { id: 'r1', ticket: '12', title: 'Past review', notes: '', likes: [], dislikes: [], at: '2026-01-01' },
              ],
            }
          : path.includes('/commands')
            ? { commands: [] }
            : { rounds: [], previews: [] };
      return Response.json(body);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        creatorId="owner"
        initialTab="reviews"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Past review', {}, { timeout: 30000 })).toBeVisible();
});

it('opens Reviews when the conversation service is unavailable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) {
        return Response.json({ error: 'ticket_conversation_unavailable' }, { status: 503 });
      }
      const body = path.includes('/commands')
        ? { commands: [{ ticket: '12', decision_id: 'd', opened_at: '2026-01-01T00:00:00Z' }] }
        : { rounds: [], reviews: [], previews: [] };
      return Response.json(body);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        creatorId="owner"
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        initialTab="reviews"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByLabelText('Review note', {}, { timeout: 30000 })).toBeVisible();
  expect(screen.queryByText('Could not load this conversation.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this conversation.');
});

it.each([
  { status: 403, error: 'forbidden' },
  { status: 503, error: 'ticket_scope_unavailable' },
])('hides cached messages and reviews when conversation returns $error', async ({ status, error }) => {
  let finishConversation!: (response: Response) => void;
  const conversation = new Promise<Response>((resolve) => {
    finishConversation = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) return conversation;
      const body = path.includes('/commands')
        ? { commands: [{ ticket: '12', decision_id: 'd', opened_at: '2026-01-01T00:00:00Z' }] }
        : { rounds: [], reviews: [], previews: [] };
      return Response.json(body);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  client.setQueryData(['ticket-conversation', 'owner', 'game', '12'], {
    messages: [{ text: 'Private worker message' }],
    workerUnavailable: false,
    workerState: 'running',
  });
  client.setQueryData(['conversation-commands', 'owner', 'game'], {
    commands: [{ ticket: '12', decision_id: 'd', opened_at: '2026-01-01T00:00:00Z' }],
  });
  client.setQueryData(['activity-ticket-detail', 'owner', 'game', '12'], {
    media: [{ id: 'still', kind: 'image', blobId: 'still-hash', caption: 'Ticket still' }],
  });
  render(
    <QueryClientProvider client={client}>
      <TicketConversation
        creatorId="owner"
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        initialTab="reviews"
        showArtifacts
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByLabelText('Review note')).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'Ticket still' })).not.toBeInTheDocument();

  finishConversation(Response.json({ error }, { status }));
  await screen.findByText('Could not load this conversation.', {}, { timeout: 30000 });
  expect(screen.queryByRole('img', { name: 'Ticket still' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Review note')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.queryByText('Private worker message')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Reviews')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load this conversation.');
});

it("gives the composer two-way voice with the ticket's Conversation", async () => {
  const fetcher = vi.fn(
    async (url: RequestInfo | URL, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          String(url).endsWith('/voice/token') && init?.method === 'POST'
            ? { token: 'vct1.a.b', url: 'wss://voice.example.test/ws', expires_at: '2026-12-11T05:00:00.000Z' }
            : { messages: [], workerUnavailable: false },
        ),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ source: 'core', daemon: 'pc', ticket: '2275', title: 'Deep links' }}
        creatorId="u-owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('dialog', { name: 'Deep links' })).toBeVisible();
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/voice/token'))).toBe(true), {
    timeout: 30000,
  });
  const probe = fetcher.mock.calls.find(([url]) => String(url).endsWith('/voice/token'));
  expect(JSON.parse(String(probe?.[1]?.body))).toEqual({
    target: { kind: 'ticket', game_id: 'core', ticket: '2275', daemon: 'pc', creator_id: 'u-owner' },
  });
  const element = await composer();
  expect(element.adapters.voice).toBeDefined();
  expectNoStandingSoundControl();
});

it('keeps an unsent message when switching to Ticket and back', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(String(url).includes('/conversation') ? { messages: [] } : { workflow: null, timeline: [] }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const draft = await composer();
  draft.value = 'Do not lose this';
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  expect(draft).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(document.querySelector('aiur-composer')).toBe(draft);
  expect(draft.value).toBe('Do not lose this');
});

it('opens the chat with a quoted reply from an earlier request', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ messages: [] })),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{
          gameId: 'game',
          ticket: '12',
          title: 'Build',
          replyTo: { key: 'answered:answer:old', text: 'Earlier direction', image: '/still.png' },
        }}
        initialTab="reviews"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Earlier direction')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
  expect(screen.queryByText('Earlier direction')).toBeNull();
});
