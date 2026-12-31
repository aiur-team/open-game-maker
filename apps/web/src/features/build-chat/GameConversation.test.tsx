import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { queryClient } from '../../app/query';
import { agentsStartText } from '../energy/LimitReached';
import { chatWorkQueryKey } from './chat-work';
import { GameConversation } from './GameConversation';
import { OWNER_ONLY_CHAT } from './game-conversation-flag';
import { enterComposerText } from './composer.testing';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));

const messages = '/games/g_1/conversation/messages';
const render = (ui: ReactElement) =>
  renderUi(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
beforeEach(() => {
  api.mockReset();
  // Unconfirmed messages are kept on the device; each case starts with none.
  localStorage.clear();
  queryClient.clear();
});
const at = '2026-12-16T21:00:00.000Z';
const answer: GameConversationTurn = {
  seq: 1,
  id: 'turn_1',
  requestId: 'original',
  message: 'Hello',
  sentAt: at,
  reply: 'Hi! What would you like to know?',
  repliedAt: at,
  proposal: null,
  jobId: null,
  admissionError: null,
  stopJobId: null,
  attachments: [],
};
// The agent took "Add a door" as a change request: the server started the work as it saved the reply.
const started: GameConversationTurn = {
  ...answer,
  message: 'Add a door',
  reply: 'On it: adding a moonlit door.',
  proposal: { kind: 'feature', complexity: 2, plan: buildChatJob().plan },
  jobId: 'j_1',
};
const job = (state: string, stageText?: string) => ({ ...buildChatJob(), id: 'j_1', state, stageText });

it('keeps failed text in chat and retries its exact draft with the original request ID', async () => {
  const posts: Array<{ requestId: string; message: string }> = [];
  const original = '  Hello there.\n  ';
  const onReply = vi.fn();
  api.mockReset().mockImplementation(async (path, init) => {
    if (path === `${messages}?branch=main&after=0`) return { messages: [], nextAfter: 0 };
    if (path !== `${messages}?branch=main` || init?.method !== 'POST') throw new Error(`Unexpected request ${path}`);
    const body = init.json as (typeof posts)[number];
    posts.push(body);
    if (posts.length === 1) throw new ApiError(503, { error: 'conversation_unavailable' });
    return { ...answer, ...body };
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" onReply={onReply} />);
  fireEvent.click(enterComposerText(original));

  const retry = await screen.findByRole('button', { name: 'Retry message' });
  expect(screen.getByText('Hello there.')).toBeVisible();
  expect(posts).toEqual([{ requestId: expect.any(String), message: original }]);
  fireEvent.click(retry);

  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
  expect(onReply).toHaveBeenCalledWith(at);
});

it.each(['a new message', 'a retried one'])('shows %s to somebody who had scrolled up', async (what) => {
  const lost = { ...answer, reply: null, repliedAt: null };
  api.mockReset().mockImplementation(async (_, init) => {
    if (init?.method === 'POST') return new Promise(() => {});
    return { messages: [what === 'a new message' ? answer : lost], nextAfter: 1 };
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  await screen.findByText('Hello');
  const log = screen.getByRole('log');
  Object.defineProperties(log, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 400 },
    scrollTop: { writable: true, value: 600 },
  });
  fireEvent.scroll(log);
  fireEvent.wheel(log);
  log.scrollTop = 100;
  fireEvent.scroll(log);
  expect(screen.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible();

  fireEvent.click(
    what === 'a new message'
      ? enterComposerText('Add a door')
      : await screen.findByRole('button', { name: 'Retry message' }),
  );
  await waitFor(() => expect(log.scrollTop).toBe(1000));
  expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
});

it('starts no work and offers no queue button: the working line shows the real stage and opens the work', async () => {
  let state = job('running', 'Building');
  const onOpenJob = vi.fn();
  api.mockReset().mockImplementation(async (path) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [started], nextAfter: 1 };
    if (path === '/jobs/j_1') return state;
    throw new Error(`Unexpected request ${path}`);
  });
  const { rerender } = render(
    <GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" onOpenJob={onOpenJob} />,
  );
  expect(await screen.findByText(started.reply!)).toBeVisible();
  const line = await screen.findByRole('button', { name: /Building/u });
  expect(screen.queryByRole('button', { name: /Queue/u })).toBeNull();
  fireEvent.click(line);
  expect(onOpenJob).toHaveBeenCalledWith('j_1');
  // Nothing in the chat itself ever asks the server for a job: the server started it.
  expect(api.mock.calls.filter(([path, init]) => init?.method === 'POST' || path.includes('confirm'))).toEqual([]);

  state = job('done');
  await queryClient.invalidateQueries({ queryKey: chatWorkQueryKey('j_1') });
  rerender(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" onOpenJob={onOpenJob} />);
  expect(await screen.findByText(`Done: ${buildChatJob().plan.title}.`)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Building/u })).toBeNull();
});

it('says a refused start in the chat', async () => {
  const refused = { ...started, jobId: null, admissionError: 'allowance_exceeded' };
  api.mockReset().mockResolvedValue({ messages: [refused], nextAfter: 1 });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByText("I couldn't start that: today's allowance is used up.")).toBeVisible();
  expect(screen.queryByText(started.reply!)).toBeNull();
  expect(screen.queryByRole('status', { name: /…/u })).toBeNull();
});

it('says why an unprovisioned game cannot take work, without promising to start', async () => {
  const refused = { ...started, jobId: null, admissionError: 'game_not_ready' };
  api.mockReset().mockResolvedValue({ messages: [refused], nextAfter: 1 });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(
    await screen.findByText(
      "I couldn't start that change because this game isn't ready for editing yet. Try again once it's ready.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(started.reply!)).toBeNull();
});

it('explains a failed start check without exposing internal details or promising to start', async () => {
  let state = job('admitted');
  api.mockReset().mockImplementation(async (path) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [started], nextAfter: 1 };
    if (path === '/jobs/j_1') return state;
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByRole('status', { name: /Starting/u })).toBeVisible();
  expect(screen.queryByText(started.reply!)).toBeNull();
  state = { ...job('failed'), failureReasons: ['preflight_studio_not_ready', '/private/internal/config'] };
  await queryClient.invalidateQueries({ queryKey: chatWorkQueryKey('j_1') });
  expect(
    await screen.findByText(
      "I couldn't start that change because the studio couldn't get a worker ready. Try again later.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(started.reply!)).toBeNull();
  expect(screen.queryByText(/private\/internal/u)).toBeNull();
  expect(screen.queryByRole('status', { name: /Starting/u })).toBeNull();
});

it('shows the waiting notice once in plain words without "Starting…", then resumes when a worker takes it', async () => {
  let state: ReturnType<typeof job> & { failureReasons?: string[]; stageText?: string } = {
    ...job('admitted'),
    failureReasons: ['preflight_studio_not_ready'],
  };
  api.mockReset().mockImplementation(async (path) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [started], nextAfter: 1 };
    if (path === '/jobs/j_1') return state;
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByText('No agent is free right now. This starts by itself as soon as one is.')).toBeVisible();
  expect(screen.getAllByText('No agent is free right now. This starts by itself as soon as one is.')).toHaveLength(1);
  expect(screen.queryByRole('status', { name: /Starting/u })).toBeNull();
  expect(screen.queryByText(started.reply!)).toBeNull();
  state = { ...job('running'), stageText: 'Building' };
  await queryClient.invalidateQueries({ queryKey: chatWorkQueryKey('j_1') });
  expect(await screen.findByText(started.reply!)).toBeVisible();
  expect(await screen.findByRole('status', { name: /Building/u })).toBeVisible();
  expect(screen.queryByText('No agent is free right now. This starts by itself as soon as one is.')).toBeNull();
});

it('waits for a saved proposal to settle, then retries the same request if the start is unconfirmed', async () => {
  const proposal = { ...started, jobId: null };
  let active = true;
  let finish!: (value: GameConversationTurn) => void;
  api.mockReset().mockImplementation(async (path, init) => {
    if (init?.method === 'POST') return new Promise((resolve) => (finish = resolve));
    return {
      messages: path.endsWith('after=0') ? [proposal] : [],
      nextAfter: 1,
      answering: active ? [proposal.id] : [],
    };
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByRole('status', { name: 'Starting…' })).toBeVisible();
  expect(screen.queryByText(started.reply!)).toBeNull();
  active = false;
  fireEvent(window, new Event('online'));
  expect(await screen.findByText("I couldn't confirm that change started.")).toBeVisible();
  expect(screen.queryByRole('status', { name: 'Starting…' })).toBeNull();
  expect(screen.queryByText(started.reply!)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry message' }));
  expect(await screen.findByRole('status', { name: 'Starting…' })).toBeVisible();
  expect(api.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([
    [
      `${messages}?branch=main`,
      expect.objectContaining({ json: { requestId: proposal.requestId, message: proposal.message } }),
    ],
  ]);
  finish({ ...proposal, ticket: { state: 'working', number: 12, url: null } });
  expect(await screen.findByText(started.reply!)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
});

it('keeps checking after a transient job read failure without promising work', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  focusManager.setFocused(true);
  let reads = 0;
  try {
    api.mockReset().mockImplementation(async (path) => {
      if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [started], nextAfter: 1 };
      if (path === '/jobs/j_1') {
        if (++reads === 1) throw new ApiError(503, { error: 'unavailable' });
        return { ...job('failed'), failureReasons: ['preflight_game_not_ready'] };
      }
      throw new Error(`Unexpected request ${path}`);
    });
    render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(queryClient.getQueryState(chatWorkQueryKey('j_1'))?.status).toBe('error');
    expect(screen.getByRole('status', { name: /Starting/u })).toBeVisible();
    expect(screen.queryByText(started.reply!)).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(5_100));
    expect(screen.getByText(/this game isn't ready for editing yet/u)).toBeVisible();
    expect(screen.queryByText(started.reply!)).toBeNull();
    expect(reads).toBe(2);
  } finally {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  }
});

it('stops the started work through the job stop path when the agent took the message as "stop"', async () => {
  const stop = { ...answer, seq: 2, id: 'turn_2', requestId: 'stop', message: 'never mind', stopJobId: 'j_1' };
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [started, stop], nextAfter: 2 };
    if (path === '/jobs/j_1') return job('running', 'Building');
    if (path === '/jobs/j_1/cancel' && init?.method === 'POST') return job('cancelled');
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByRole('status', { name: /Stopping/u })).toBeVisible();
  await waitFor(() =>
    expect(api.mock.calls.filter(([path]) => path === '/jobs/j_1/cancel')).toEqual([
      [
        '/jobs/j_1/cancel',
        expect.objectContaining({ method: 'POST', reauthenticate: false, expectedUserId: 'creator' }),
      ],
    ]),
  );
});

it("tells a collaborator that only the game's owner can chat, and keeps their draft", async () => {
  api.mockImplementation((path, init) =>
    init?.method === 'POST'
      ? Promise.reject(new ApiError(403, { error: 'conversation_owner_only' }))
      : Promise.resolve({ messages: [], nextAfter: 0 }),
  );
  render(<GameConversation gameId="g_1" branchId="main" viewerId="collaborator" title="Blobs" />);
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await expect(composer.onSend!('hi', [])).rejects.toBeInstanceOf(ApiError);
  expect(await screen.findByText("Only the game's owner can chat with its agent.")).toHaveAttribute('role', 'alert');
  // The refused message was never stored, so it leaves no bubble and no dead retry.
  expect(screen.queryByText('hi')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry message' })).not.toBeInTheDocument();
  expect(api.mock.calls.filter(([path]) => path.startsWith('/jobs'))).toEqual([]);
});

it('shows a finished task of somebody else as the owner’s chat, with nothing to press (#3791)', async () => {
  api.mockRejectedValue(new ApiError(403, { error: 'conversation_owner_only' }));
  render(<GameConversation gameId="g_1" branchId="main" taskJobId="j_1" viewerId="admin" title="Blobs" />);
  expect(await screen.findByText(OWNER_ONLY_CHAT)).toHaveAttribute('role', 'alert');
  expect(screen.queryByText(/could not load/u)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry history' })).toBeNull();
  expect(document.querySelector<ComposerElement>('aiur-composer')!.disabled).toBe(true);
});

it('says on the message why its retry is refused at a limit, until it goes through (#3791)', async () => {
  const stored: GameConversationTurn = { ...answer, reply: null, repliedAt: null };
  let refusal: ApiError | undefined = new ApiError(429, {
    error: 'conversation_daily_limit',
    details: { resetsAt: at },
  });
  api.mockImplementation(async (path, init) => {
    if (init?.method !== 'POST')
      return path.endsWith('after=0') ? { messages: [stored], nextAfter: 1 } : { messages: [], nextAfter: 1 };
    if (refusal) throw refusal;
    return answer;
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Blobs" />);
  const retry = () => screen.findByRole('button', { name: 'Retry message' });
  const waiting = `Message limit reached. You can write again ${agentsStartText(at)}.`;
  expect(await screen.findByText(/Message not confirmed\./u)).toBeVisible();
  fireEvent.click(await retry());
  expect((await screen.findByText(new RegExp(waiting, 'u'))).textContent).toBe(`${waiting} Retry message`);
  expect(screen.queryByText(/Message not confirmed\./u)).toBeNull();
  refusal = new ApiError(503, { error: 'paused_by_admin' });
  fireEvent.click(await retry());
  expect(await screen.findByText(/Paused by an admin\. Try again later\./u)).toBeVisible();
  refusal = new ApiError(502, { error: 'conversation_reply_unavailable' });
  fireEvent.click(await retry());
  expect(await screen.findByText(/Message not confirmed\./u)).toBeVisible();
  refusal = undefined;
  fireEvent.click(await retry());
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
});

it('keeps a stored turn visible when its retry is refused after the server saved it', async () => {
  const stored: GameConversationTurn = { ...answer, reply: null, repliedAt: null };
  api.mockImplementation((path, init) =>
    init?.method === 'POST'
      ? Promise.reject(new ApiError(409, { error: 'conversation_turn_in_progress' }))
      : // Like the server, history after the cursor does not resend a turn already read.
        Promise.resolve(
          path.endsWith('after=0') ? { messages: [stored], nextAfter: 1 } : { messages: [], nextAfter: 1 },
        ),
  );
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Blobs" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(messages + '?branch=main', expect.anything()));
  // The server holds this message; dropping it would hide it until a reload and invite a duplicate send.
  expect(await screen.findByText('Hello')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Retry message' })).toBeVisible();
});

it('reports stored history so the coming-soon page shows the bubble, and stays quiet with none', async () => {
  api.mockReset().mockResolvedValue({ messages: [answer], nextAfter: 1 });
  const onHistory = vi.fn();
  const { unmount } = render(
    <GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Blobs" onHistory={onHistory} />,
  );
  await waitFor(() => expect(onHistory).toHaveBeenCalled());
  unmount();
  queryClient.clear();
  api.mockReset().mockResolvedValue({ messages: [], nextAfter: 0 });
  const quiet = vi.fn();
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Blobs" onHistory={quiet} />);
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(quiet).not.toHaveBeenCalled();
});

it('shows Thinking for a stored unanswered turn, then Retry if the server stops answering', async () => {
  const stored = { ...answer, reply: null, repliedAt: null };
  let answering = true;
  api.mockReset().mockImplementation(async (path) => ({
    messages: path.endsWith('after=0') ? [stored] : [],
    nextAfter: 1,
    answering: answering ? [stored.id] : [],
  }));
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  expect(await screen.findByRole('status', { name: 'Thinking…' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
  answering = false;
  fireEvent(window, new Event('online'));
  expect(await screen.findByRole('button', { name: 'Retry message' })).toBeVisible();
  expect(screen.queryByRole('status', { name: 'Thinking…' })).toBeNull();
});
