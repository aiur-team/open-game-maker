import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { expectNoStandingSoundControl } from '../build-chat/expect-no-sound-control';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { TicketConversation } from './TicketConversation';

vi.mock('./HistoryCommandCard', () => ({ HistoryCommandCard: () => <input aria-label="Review note" /> }));
vi.mock('../../routes/games/useGames', () => ({ useGames: () => ({ data: undefined }) }));
// The stubs below answer every address alike, which is no sign-in at all.
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: undefined }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const detail = { title: 'Build', status: 'working', media: [], timeline: [] };
const pastReview = {
  id: 'r1',
  ticket: '12',
  title: 'Past review',
  notes: 'Done',
  likes: [],
  dislikes: [],
  at: '2026-01-01',
};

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

// The approved desktop window shows both columns, so nothing is behind a tab and a click outside closes it.
it('shows the details beside the messages on desktop', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1000px)',
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ messages: [{ text: 'Placing tree clusters', id: 'm1' }] })),
  );
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '41', title: 'Forest road' }} onClose={onClose} />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole('dialog', { name: '#41 Forest road' });
  expect(dialog).toHaveClass('ticket-conversation-dialog', 'tkm');
  expect(await within(dialog).findByText('Placing tree clusters', {}, { timeout: 30000 })).toBeVisible();
  expect(within(dialog).getByRole('region', { name: 'Task timeline' })).toBeVisible();
  expect(dialog.querySelector('aiur-composer')).not.toBeNull();
  expect(within(dialog).queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('group', { name: 'Conversation' })).not.toBeInTheDocument();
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

it.each([undefined, 'ticket'] as const)('switches conversation tabs from %s', async (initialTab) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      const body = path.includes('/conversation')
        ? { messages: [{ text: 'Chat message' }] }
        : path.includes('/detail')
          ? detail
          : path.includes('/reviews')
            ? { reviews: [pastReview] }
            : path.includes('/commands')
              ? { commands: [] }
              : path.includes('/previews')
                ? { previews: [] }
                : { rounds: [], stills: [], pending: 0 };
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
  // Messages and Task use the UI library's segmented control.
  const sections = screen.getByRole('group', { name: 'Conversation' });
  expect(sections).toHaveClass('ogm-glass-segmented');
  if (initialTab === 'ticket') {
    expect(within(sections).getByRole('button', { name: 'Task' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(sections).getByRole('button', { name: 'Messages' }));
  }
  expect(await screen.findByText('Chat message', {}, { timeout: 30000 })).toBeVisible();
  expect(within(sections).getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(sections).getByRole('button', { name: 'Task' }));
  expect(await screen.findByText('Task timeline')).toBeVisible();
  // Kevin (#2954 r3): "remove reviews". The Task tab is the board's, with no Reviews control.
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  expect(screen.queryByText('Chat message')).toBeNull();
  fireEvent.click(within(sections).getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('Chat message')).toBeVisible();
});

// Kevin 2026-12-22: only what is active stays open; finished requests sit behind "Past Requests", in line underneath.
it('opens a task’s past requests in line under its open ones', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      const body = path.includes('/conversation')
        ? { messages: [] }
        : path.includes('/detail')
          ? detail
          : path.includes('/reviews')
            ? { reviews: [pastReview] }
            : path.includes('/commands')
              ? { commands: [] }
              : { rounds: [], previews: [], stills: [], pending: 0 };
      return Response.json(body);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        creatorId="owner"
        initialTab="ticket"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const past = await screen.findByRole('button', { name: 'Past Requests 1' }, { timeout: 30000 });
  expect(past).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Past review')).toBeNull();
  fireEvent.click(past);
  expect(past).toHaveAttribute('aria-expanded', 'true');
  expect(within(screen.getByRole('group', { name: 'Past Requests' })).getByText('Past review')).toBeVisible();
  fireEvent.click(past);
  expect(screen.queryByText('Past review')).toBeNull();
});

it('still lists a task’s requests when the conversation service is unavailable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/conversation')) {
        return Response.json({ error: 'ticket_conversation_unavailable' }, { status: 503 });
      }
      const body = path.includes('/commands')
        ? { commands: [{ ticket: '12', decision_id: 'd', opened_at: '2026-01-01T00:00:00Z' }] }
        : path.includes('/detail')
          ? detail
          : { rounds: [], reviews: [], previews: [], stills: [], pending: 0 };
      return Response.json(body);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        creatorId="owner"
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        initialTab="ticket"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Open request/u }, { timeout: 30000 }));
  expect(screen.getByLabelText('Review note')).toBeVisible();
  expect(screen.getByText('Could not load this conversation.')).not.toBeVisible();
  expect(screen.queryByText('Could not load requests.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this conversation.');
});

it.each([
  { status: 403, error: 'forbidden' },
  { status: 503, error: 'ticket_scope_unavailable' },
])('shows nothing from an earlier visit when the conversation returns $error', async ({ status, error }) => {
  let refused = false;
  let refuse!: () => void;
  const gate = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  const still = { id: 'still', kind: 'image', blobId: `sha256:${'a'.repeat(64)}`, caption: 'Task still' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (refused && /\/(?:conversation|detail)(?:\?|$)/u.test(path)) {
        await gate;
        return Response.json({ error }, { status });
      }
      return Response.json(
        path.includes('/conversation')
          ? { messages: [{ text: 'Private worker message' }] }
          : path.includes('/detail')
            ? { title: 'Build', status: 'working', media: [still], timeline: [] }
            : path.includes('/commands')
              ? { commands: [{ ticket: '12', decision_id: 'd', opened_at: '2026-01-01T00:00:00Z' }] }
              : { rounds: [], reviews: [], previews: [], stills: [], pending: 0 },
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const open = () =>
    render(
      <QueryClientProvider client={client}>
        <TicketConversation
          creatorId="owner"
          ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
          initialTab="ticket"
          showArtifacts
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
  const request = () => screen.queryByRole('button', { name: /^Open request/u });
  const first = open();
  expect(await screen.findByRole('img', { name: 'Task still' }, { timeout: 30000 })).toBeVisible();
  await waitFor(() => expect(request()).toBeVisible(), { timeout: 30000 });
  first.unmount();

  refused = true;
  open();
  const hidden = () => {
    expect(screen.queryByRole('img', { name: 'Task still' })).not.toBeInTheDocument();
    expect(request()).not.toBeInTheDocument();
    expect(screen.queryByText('Private worker message')).not.toBeInTheDocument();
  };
  hidden();
  refuse();
  expect(await screen.findByText('Could not load requests.', {}, { timeout: 30000 })).toBeVisible();
  hidden();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  hidden();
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

it('keeps an unsent message when switching to Task and back', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/conversation')
          ? { messages: [] }
          : String(url).includes('/detail')
            ? detail
            : { workflow: null, timeline: [], stills: [], pending: 0 },
      ),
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
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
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
        initialTab="ticket"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Earlier direction')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
  expect(screen.queryByText('Earlier direction')).toBeNull();
});
