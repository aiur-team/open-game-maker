import type { AiurComposer as Composer } from '@aiur/conversation';
import { Dictation } from '@ogm/voice-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { GameEditWorkspace } from '../../routes/game/EditWorkspace';
import { BuildChatDock } from './BuildChatDock';
import { conversationJobQueryKey } from './conversation';
import { useDock } from './dock';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

const api = vi.hoisted(() => vi.fn());
const viewer = vi.hoisted(() => ({ id: 'creator' as string | undefined }));
const subscribeChat = vi.hoisted(() => vi.fn(() => () => {}));
const scope = '/games/g_1/conversation/messages?branch=main';
const job = buildChatJob({ gameId: 'g_1', branchId: 'main' });

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: viewer.id ? { user: { id: viewer.id } } : undefined }),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('./jobs', async (original) => ({
  ...(await original<typeof import('./jobs')>()),
  useMyJobs: () => ({ jobs: [job] }),
  useBudgetUnitLabel: () => 'Minerals',
}));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat,
}));

beforeEach(() => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  viewer.id = 'creator';
  useDock.getState().reset();
  api.mockReset();
  subscribeChat.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function openChat(entry: 'editor' | 'dock', queryClient = new QueryClient()) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        {entry === 'editor' ? (
          <GameEditWorkspace
            editing
            game={<div />}
            conversation={{
              gameId: 'g_1',
              branchId: 'main',
              title: 'Blobs',
              job,
              reading: 'inline',
              onAdmitted: vi.fn(),
            }}
          />
        ) : (
          <BuildChatDock />
        )}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  if (entry === 'editor') fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  else act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Blobs' }));
  return view;
}

async function send(text: string) {
  const composer = document.querySelector<Composer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  return composer.onSend!(text, []);
}

it.each(['editor', 'dock'] as const)(
  'offers voice in the %s, sends a greeting to its private thread and reloads it',
  async (entry) => {
    vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
    let stored: GameConversationTurn | undefined;
    let respond: (() => void) | undefined;
    api.mockImplementation((path: string, init: { method?: string; json?: { requestId: string; message: string } }) => {
      if (path === '/voice/token' && init.method === 'POST')
        return Promise.resolve({
          token: 'token',
          url: 'wss://example.test/ws/voice',
          expires_at: new Date(Date.now() + 300_000).toISOString(),
        });
      if (path === scope && init.method === 'POST') {
        return new Promise((resolve) => {
          respond = () => {
            stored = {
              seq: 1,
              id: 'turn_1',
              requestId: init.json!.requestId,
              sentAt: '2026-12-16T11:00:00Z',
              message: init.json!.message,
              repliedAt: '2026-12-16T11:00:01Z',
              reply: 'Hi! What would you like to know about Blobs?',
              proposal: null,
              jobId: null,
              admissionError: null,
              stopJobId: null,
              attachments: [],
            };
            resolve(stored);
          };
        });
      }
      if (path.startsWith(`${scope}&after=`))
        return Promise.resolve({ messages: stored ? [stored] : [], nextAfter: stored ? 1 : 0 });
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });

    const view = openChat(entry);
    const mic = document.querySelector('aiur-composer')!.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
    await waitFor(() => expect(mic.hidden).toBe(false));
    let sent: Promise<unknown>;
    await act(async () => {
      sent = send('hi');
    });
    expect(await screen.findByText('hi')).toBeVisible();
    expect(screen.queryByText(stored?.reply ?? 'Hi! What would you like to know about Blobs?')).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({
        method: 'POST',
        expectedUserId: 'creator',
        json: { requestId: expect.any(String), message: 'hi' },
      }),
    );

    await act(async () => {
      respond!();
      await sent;
    });
    expect(await screen.findByText(stored!.reply!)).toBeVisible();
    expect(api.mock.calls.filter(([path]) => path.startsWith('/jobs'))).toEqual([]);
    const writes = api.mock.calls.filter(([, init]) => init?.method === 'POST').map(([path]) => path);
    expect(writes.sort()).toEqual([scope, '/voice/token'].sort());
    expect(api).toHaveBeenCalledWith(
      '/voice/token',
      expect.objectContaining({
        method: 'POST',
        json: {
          target: {
            kind: 'game_conversation',
            game_id: 'g_1',
            branch_id: 'main',
            creator_id: 'creator',
            session_id: expect.any(String),
          },
        },
      }),
    );

    view.unmount();
    openChat(entry);
    expect(await screen.findByText(stored!.reply!)).toBeVisible();
    expect(screen.getByText('hi')).toBeVisible();
  },
);

it('shows a retryable error on an unavailable server and makes no job request', async () => {
  api.mockRejectedValue(new ApiError(503, { error: 'conversation_unavailable' }));
  openChat('dock');
  await act(() => send('hi'));
  expect(await screen.findByRole('button', { name: 'Retry message' })).toBeVisible();
  expect(api.mock.calls.filter(([path]) => path.startsWith('/jobs'))).toEqual([]);
});

it('does not expose a legacy composer while an opted-in draft has no viewer', () => {
  viewer.id = undefined;
  openChat('dock');
  expect(document.querySelector('aiur-composer')).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it('opens started work from its working line by ID when it has not appeared in the list', async () => {
  const queued = buildChatJob({ id: 'j_queued', gameId: 'g_1', branchId: 'main' });
  const at = '2026-12-16T11:00:00Z';
  let lookups = 0;
  // The working line polls the job too; only the lookup a test step arms fails.
  let failNext = false;
  api.mockImplementation((path: string) => {
    if (path === '/jobs/j_queued') {
      lookups++;
      if (!failNext) return Promise.resolve(queued);
      failNext = false;
      return Promise.reject(new ApiError(503, {}));
    }
    if (path === `${scope}&after=1`) return Promise.resolve({ messages: [], nextAfter: 1 });
    if (path === `${scope}&after=0`) {
      const receipt: GameConversationTurn = {
        seq: 1,
        id: 'turn_1',
        requestId: 'request_1',
        message: 'Add a red door',
        sentAt: at,
        reply: 'I can add a red door.',
        repliedAt: at,
        proposal: { kind: 'feature', complexity: 2, plan: queued.plan },
        jobId: queued.id,
        admissionError: null,
        stopJobId: null,
        attachments: [],
      };
      return Promise.resolve({ messages: [receipt], nextAfter: 1 });
    }
    return Promise.reject(new Error(`Unexpected request: ${path}`));
  });
  const queryClient = new QueryClient();
  let finishModalLookup!: (job: typeof queued) => void;
  const modalLookup = queryClient.prefetchQuery({
    queryKey: [...conversationJobQueryKey(queued.id), 'creator', undefined],
    queryFn: () => new Promise<typeof queued>((resolve) => (finishModalLookup = resolve)),
  });
  openChat('dock', queryClient);
  const line = await screen.findByRole('button', { name: /In progress/u });
  failNext = true;
  fireEvent.click(line);
  expect(await screen.findByText('The build conversation could not load.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: queued.plan.title })).toBeVisible();
  expect(api).toHaveBeenCalledWith('/jobs/j_queued', expect.objectContaining({ expectedUserId: 'creator' }));
  expect(subscribeChat).toHaveBeenCalledWith('j_queued', 0, expect.any(Function));

  // A later background refetch that fails transiently must not tear down the loaded build chat.
  lookups = 0;
  failNext = true;
  await act(() => queryClient.refetchQueries({ queryKey: conversationJobQueryKey(queued.id) }));
  expect(lookups).toBe(1);
  const dockKey = [...conversationJobQueryKey(queued.id), 'creator', undefined, 'dock'];
  await waitFor(() => expect(queryClient.getQueryState(dockKey)?.status).toBe('error'));
  expect(screen.getByRole('heading', { name: queued.plan.title })).toBeVisible();
  expect(screen.queryByText('The build conversation could not load.')).not.toBeInTheDocument();
  await act(async () => {
    finishModalLookup(queued);
    await modalLookup;
  });
});
