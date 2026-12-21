import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { queryClient } from '../../app/query';
import { chatWorkQueryKey } from './chat-work';
import { GameConversation } from './GameConversation';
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
beforeEach(() => queryClient.clear());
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
      ['/jobs/j_1/cancel', expect.objectContaining({ method: 'POST' })],
    ]),
  );
});

async function sendImageWithReplyPending(retryError?: ApiError) {
  URL.createObjectURL = vi.fn(() => 'blob:local-preview');
  const file = new File(['png'], 'shot.png', { type: 'image/png' });
  const original = '  Like this\n  ';
  const image = { kind: 'image' as const, name: file.name, mime: 'image/webp' as const, bytes: 10 };
  const uploads: File[] = [];
  const posts: { requestId: string; message: string; attachments: string[] }[] = [];
  const replied = (post: (typeof posts)[number]): GameConversationTurn => ({
    ...answer,
    ...post,
    attachments: [{ ...image, id: post.attachments[0]!, url: 'blob:stored-preview' }],
  });
  let resolveReply!: (turn: GameConversationTurn) => void;
  let rejectReply!: (error: ApiError) => void;
  const reply = new Promise<GameConversationTurn>((resolve, reject) => {
    resolveReply = resolve;
    rejectReply = reject;
  });
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [], nextAfter: 0 };
    if (path === '/games/g_1/conversation/uploads?branch=main') {
      uploads.push(init?.body as File);
      return { ...image, id: `a_${uploads.length}` };
    }
    if (path === `${messages}?branch=main` && init?.method === 'POST') {
      const post = init.json as (typeof posts)[number];
      posts.push(post);
      if (posts.length === 2 && retryError) throw retryError;
      return posts.length === 1 ? reply : replied(post);
    }
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  const chip = () => composer.shadowRoot!.querySelector('[part="attachment"]');
  enterComposerText(original);
  fireEvent.change(picker, { target: { files: [file] } });
  await waitFor(() => expect(composer.attachments).toHaveLength(1));
  const attachment = composer.attachments[0];
  expect(chip()).toHaveTextContent(file.name);
  let sending!: Promise<boolean>;
  await act(async () => {
    sending = composer.send();
  });
  expect(await screen.findByText('Like this')).toBeVisible();
  expect(await screen.findByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'blob:local-preview');
  expect(posts).toEqual([{ requestId: expect.any(String), message: original, attachments: ['a_1'] }]);
  expect(await screen.findByRole('status', { name: 'Thinking…' })).toBeVisible();
  expect(api).toHaveBeenCalledWith(
    '/games/g_1/conversation/uploads?branch=main',
    expect.objectContaining({ method: 'POST', reauthenticate: true, body: file }),
  );
  // The server is still holding the POST open, but the draft has moved to the thread.
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(chip()).toBeNull();

  const settle = (error?: ApiError) =>
    act(async () => {
      if (error) rejectReply(error);
      else resolveReply(replied(posts[0]!));
      await sending;
    });
  return { composer, chip, original, file, attachment, posts, uploads, sending, settle };
}

it('clears the sent message and attachment while thinking, before the reply arrives', async () => {
  const { composer, sending, settle } = await sendImageWithReplyPending();
  await settle();
  expect(await sending).toBe(true);
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
});

it.each([
  { status: 403, error: 'conversation_owner_only' },
  { status: 422, error: 'attachment_not_found' },
])('restores the exact message and file when the delayed send is refused with $error', async ({ status, error }) => {
  // jsdom has no DataTransfer constructor, which the composer uses to populate the native file picker.
  vi.stubGlobal(
    'DataTransfer',
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  try {
    const { composer, chip, original, file, attachment, posts, uploads, sending, settle } =
      await sendImageWithReplyPending();
    await settle(new ApiError(status, { error }));
    expect(await sending).toBe(false);
    expect(composer.value).toBe(original);
    await waitFor(() => expect(composer.attachments).toEqual([{ name: file.name, file }]));
    expect(composer.attachments[0]).toBe(attachment);
    expect(chip()).toHaveTextContent(file.name);
    expect(screen.queryByText('Like this')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry message' })).not.toBeInTheDocument();

    await act(async () => expect(await composer.send()).toBe(true));
    expect(uploads).toEqual(status === 422 ? [file, file] : [file]);
    expect(posts[1]).toMatchObject({ message: original, attachments: [status === 422 ? 'a_2' : 'a_1'] });
    expect(await screen.findByText(answer.reply!)).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps a failed in-flight message and attachment in the thread for an idempotent retry', async () => {
  const { composer, posts, uploads, file, settle } = await sendImageWithReplyPending();
  await settle(new ApiError(503, { error: 'conversation_unavailable' }));
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(screen.getByText('Like this')).toBeVisible();
  expect(screen.getByRole('img', { name: file.name })).toHaveAttribute('src', 'blob:local-preview');
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(uploads).toEqual([file]);
});

it.each([
  { status: 403, error: 'conversation_owner_only' },
  { status: 409, error: 'conversation_turn_in_progress' },
])('keeps a failed local message and its attachment when retry receives $error', async ({ status, error }) => {
  const { composer, posts, uploads, file, settle } = await sendImageWithReplyPending(new ApiError(status, { error }));
  await settle(new ApiError(503, { error: 'conversation_unavailable' }));
  const retry = await screen.findByRole('button', { name: 'Retry message' });
  await act(async () => fireEvent.click(retry));

  expect(posts).toEqual([posts[0], posts[0]]);
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(screen.getByText('Like this')).toBeVisible();
  expect(screen.getByRole('img', { name: file.name })).toHaveAttribute('src', 'blob:local-preview');
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0], posts[0]]);
  expect(uploads).toEqual([file]);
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
