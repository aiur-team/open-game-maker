import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { queryClient } from '../../app/query';
import { agentsStartText } from '../energy/LimitReached';
import { resetChatAssetDrafts } from './asset-draft';
import type { ComposerAssetDrawer } from './ComposerAssetDrawer';
import { GameConversation } from './GameConversation';
import { OWNER_ONLY_CHAT } from './game-conversation-flag';
import { enterComposerText } from './composer.testing';
import type { GameConversationTurn } from './useGameConversation';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('./ComposerAssetDrawer', () => ({
  // It needs the game, or the thumbs that are given there would not be saved with it.
  ComposerAssetDrawer: ({ game, onAttach }: ComponentProps<typeof ComposerAssetDrawer>) => (
    <button onClick={() => onAttach([{ id: 't1:ssi/pine@1.0', name: 'Pine' }])}>Pick Pine for {game?.id}</button>
  ),
}));

const messages = '/games/g_1/conversation/messages';
const render = (ui: ReactElement) =>
  renderUi(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
beforeEach(() => {
  queryClient.clear();
  resetChatAssetDrafts();
  URL.createObjectURL = vi.fn(() => 'blob:local-preview');
  URL.revokeObjectURL = vi.fn();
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

function tagPine(composer: ComposerElement) {
  fireEvent.click(composer.shadowRoot!.querySelector('[part="attach"]')!);
  fireEvent.click(screen.getByRole('button', { name: 'Pick Pine for g_1' }));
  expect(screen.getByLabelText('Tagged assets')).toHaveTextContent('Pine');
}

it.each(['', '  Add trees\n  '])('sends staged assets immediately with draft %j', async (draft) => {
  const reference = 'Asset IDs: ["t1:ssi/pine@1.0"]';
  const message = draft ? `${reference}\n\nAdd trees` : reference;
  let finish!: (turn: GameConversationTurn) => void;
  const reply = new Promise<GameConversationTurn>((resolve) => (finish = resolve));
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [], nextAfter: 0 };
    if (path === `${messages}?branch=main` && init?.method === 'POST') return reply;
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  tagPine(composer);
  fireEvent.click(draft ? enterComposerText(draft) : screen.getByRole('button', { name: 'Send tagged assets' }));
  expect(composer.value).toBe('');
  /* In the conversation it is a tag, and the words alone. */
  expect(screen.getByText('pine')).toBeVisible();
  expect(screen.queryByText(/Asset IDs:/u)).toBeNull();
  if (draft) expect(screen.getByText('Add trees')).toBeVisible();
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(`${messages}?branch=main`, expect.objectContaining({ method: 'POST' })),
  );
  const post = api.mock.calls.find(([path, init]) => path === `${messages}?branch=main` && init?.method === 'POST')![1]!
    .json as { requestId: string; message: string };
  expect(post).toEqual({ requestId: expect.any(String), message });
  await act(async () => finish({ ...answer, ...post }));
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(screen.queryByLabelText('Tagged assets')).toBeNull();
});

async function sendImageWithReplyPending(retryError?: ApiError) {
  const file = new File(['png'], 'shot.png', { type: 'image/png' });
  const original = '  Like this\n  ';
  const image = { kind: 'image' as const, name: file.name, mime: 'image/webp' as const, bytes: 10 };
  let resolveUpload!: (attachment: typeof image & { id: string }) => void;
  const upload = new Promise<typeof image & { id: string }>((resolve) => {
    resolveUpload = resolve;
  });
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
      return uploads.length === 1 ? upload : { ...image, id: `a_${uploads.length}` };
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
    // The UI must not wait for the upload response to clear the draft.
    expect(composer.value).toBe('');
    expect(composer.attachments).toEqual([]);
    expect(chip()).toBeNull();
  });
  expect(uploads).toEqual([file]);
  expect(await screen.findByText('Like this')).toBeVisible();
  expect(await screen.findByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'blob:local-preview');
  expect(posts).toEqual([]);
  expect(await screen.findByRole('status', { name: 'Sending…' })).toBeVisible();
  await act(async () => resolveUpload({ ...image, id: 'a_1' }));
  expect(posts).toEqual([{ requestId: expect.any(String), message: original, attachments: ['a_1'] }]);
  expect(await screen.findByRole('status', { name: 'Thinking…' })).toBeVisible();
  expect(api).toHaveBeenCalledWith(
    '/games/g_1/conversation/uploads?branch=main',
    expect.objectContaining({ method: 'POST', body: file }),
  );
  expect(api).not.toHaveBeenCalledWith(
    '/games/g_1/conversation/uploads?branch=main',
    expect.objectContaining({ reauthenticate: true }),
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

it('moves text and picture to the thread while uploading and replaces the local echo with the confirmed turn', async () => {
  const { composer, sending, settle } = await sendImageWithReplyPending();
  await settle();
  expect(await sending).toBe(true);
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(screen.getAllByText('Like this')).toHaveLength(1);
  expect(screen.getByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'blob:stored-preview');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-preview');
  expect(screen.queryByRole('status', { name: 'Sending…' })).toBeNull();
  expect(screen.queryByRole('status', { name: 'Thinking…' })).toBeNull();
});

it.each([
  ['by the owner-only policy', new ApiError(403, { error: 'conversation_owner_only' }), OWNER_ONLY_CHAT],
  [
    'at a limit',
    new ApiError(429, { error: 'rate_limited', details: { resetsAt: at } }),
    `Message limit reached. You can write again ${agentsStartText(at)}.`,
  ],
])('restores the exact message and file when the delayed send is refused %s', async (_, refusal, line) => {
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
    await settle(refusal);
    expect(await sending).toBe(false);
    expect(screen.getByText(line)).toHaveAttribute('role', 'alert');
    expect(composer.value).toBe(original);
    await waitFor(() => expect(composer.attachments).toEqual([{ name: file.name, file }]));
    expect(composer.attachments[0]).toBe(attachment);
    expect(chip()).toHaveTextContent(file.name);
    expect(screen.queryByText('Like this')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry message' })).not.toBeInTheDocument();

    await act(async () => expect(await composer.send()).toBe(true));
    expect(uploads).toEqual([file]);
    expect(posts[1]).toMatchObject({ message: original, attachments: ['a_1'] });
    expect(await screen.findByText(answer.reply!)).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('re-uploads a refused attachment ID and retries the same message from the thread', async () => {
  const { composer, posts, uploads, file, settle } = await sendImageWithReplyPending();
  await settle(new ApiError(422, { error: 'attachment_not_found' }));
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  expect(screen.getByText('Like this')).toBeVisible();
  expect(screen.getByRole('img', { name: file.name })).toHaveAttribute('src', 'blob:local-preview');
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(posts).toEqual([posts[0], { ...posts[0], attachments: ['a_2'] }]);
  expect(uploads).toEqual([file, file]);
});

it.each([
  ['the server rejects the picture itself', new ApiError(422, { error: 'invalid_image' }), 'Message not sent.'],
  [
    'the picture limit is reached',
    new ApiError(429, { error: 'conversation_upload_limit' }),
    'Picture limit reached. Try again later.',
  ],
])('restores the editable original draft and tags when %s', async (_, refusal, line) => {
  vi.stubGlobal(
    'DataTransfer',
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  try {
    const original = '  Use this picture\n  ';
    const file = new File(['invalid'], 'shot.png', { type: 'image/png' });
    let rejectUpload!: (error: ApiError) => void;
    const upload = new Promise<never>((_, reject) => (rejectUpload = reject));
    api.mockReset().mockImplementation(async (path) => {
      if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [], nextAfter: 0 };
      if (path === '/games/g_1/conversation/uploads?branch=main') return upload;
      throw new Error(`Unexpected request ${path}`);
    });
    render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
    const composer = document.querySelector<ComposerElement>('aiur-composer')!;
    tagPine(composer);
    enterComposerText(original);
    fireEvent.change(composer.shadowRoot!.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(composer.attachments).toHaveLength(1));
    let sending!: Promise<boolean>;
    await act(async () => {
      sending = composer.send();
    });
    expect(composer.value).toBe('');
    expect(screen.getByRole('img', { name: file.name })).toHaveAttribute('src', 'blob:local-preview');
    await act(async () => {
      rejectUpload(refusal);
      await sending;
    });
    expect(await sending).toBe(false);
    expect(screen.getByRole('alert')).toHaveTextContent(line);
    expect(composer.value).toBe(original);
    expect(composer.disabled).toBe(false);
    await waitFor(() => expect(composer.attachments).toEqual([{ name: file.name, file }]));
    expect(screen.getByLabelText('Tagged assets')).toHaveTextContent('Pine');
    expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
    expect(screen.queryByRole('img', { name: file.name })).toBeNull();
    expect(api.mock.calls.some(([path, init]) => path === `${messages}?branch=main` && init?.method === 'POST')).toBe(
      false,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  { status: 503, error: 'conversation_unavailable' },
  { status: 409, error: 'conversation_turn_in_progress' },
])(
  'keeps a failed in-flight message and attachment for an idempotent retry after $error',
  async ({ status, error }) => {
    const { composer, posts, uploads, file, settle } = await sendImageWithReplyPending();
    await settle(new ApiError(status, { error }));
    expect(composer.value).toBe('');
    expect(composer.attachments).toEqual([]);
    expect(screen.getByText('Like this')).toBeVisible();
    expect(screen.getByRole('img', { name: file.name })).toHaveAttribute('src', 'blob:local-preview');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
    expect(await screen.findByText(answer.reply!)).toBeVisible();
    expect(posts).toEqual([posts[0], posts[0]]);
    expect(uploads).toEqual([file]);
  },
);

it('keeps the failed upload in chat and retries only the picture that did not upload', async () => {
  const first = new File(['first'], 'first.png', { type: 'image/png' });
  const second = new File(['second'], 'second.png', { type: 'image/png' });
  const original = '  Two pictures\n  ';
  const image = { kind: 'image' as const, mime: 'image/webp' as const, bytes: 10 };
  const uploads: File[] = [];
  const posts: { requestId: string; message: string; attachments: string[] }[] = [];
  let finishFirst!: () => void;
  const firstPending = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [], nextAfter: 0 };
    if (path === '/games/g_1/conversation/uploads?branch=main') {
      const file = init?.body as File;
      uploads.push(file);
      if (file === first) await firstPending;
      if (file === second && uploads.filter((upload) => upload === second).length === 1) {
        throw new ApiError(503, { error: 'unavailable' });
      }
      return { ...image, name: file.name, id: file === first ? 'a_1' : 'a_2' };
    }
    if (path === `${messages}?branch=main` && init?.method === 'POST') {
      const post = init.json as (typeof posts)[number];
      posts.push(post);
      return {
        ...answer,
        ...post,
        attachments: [first, second].map((file, index) => ({
          ...image,
          id: post.attachments[index],
          name: file.name,
          url: `blob:stored-${index}`,
        })),
      };
    }
    throw new Error(`Unexpected request ${path}`);
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />);
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [first, second] } });
  await waitFor(() => expect(composer.attachments).toHaveLength(2));
  fireEvent.click(enterComposerText(original));
  expect(composer.value).toBe('');
  expect(composer.attachments).toEqual([]);
  await waitFor(() => expect(uploads).toEqual([first, second]));
  expect(await screen.findByText('Two pictures')).toBeVisible();
  expect(await screen.findByRole('img', { name: first.name })).toHaveAttribute('src', 'blob:local-preview');
  expect(screen.getByRole('img', { name: second.name })).toHaveAttribute('src', 'blob:local-preview');
  expect(screen.getByRole('status', { name: 'Sending…' })).toBeVisible();
  expect(posts).toEqual([]);
  await act(async () => finishFirst());

  const retry = await screen.findByRole('button', { name: 'Retry message' });
  expect(screen.getByText('Two pictures')).toBeVisible();
  expect(screen.getByRole('img', { name: first.name })).toBeVisible();
  expect(screen.getByRole('img', { name: second.name })).toBeVisible();
  expect(composer.attachments).toEqual([]);
  expect(posts).toEqual([]);
  fireEvent.click(retry);
  expect(await screen.findByText(answer.reply!)).toBeVisible();
  expect(uploads).toEqual([first, second, second]);
  expect(posts).toEqual([{ requestId: expect.any(String), message: original, attachments: ['a_1', 'a_2'] }]);
  expect(screen.getAllByText('Two pictures')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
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
