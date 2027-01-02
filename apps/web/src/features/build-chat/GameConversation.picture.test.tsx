import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { queryClient } from '../../app/query';
import { ApiError, type ApiInit } from '../../lib/api/client';
import { editorAssetDraftKey, resetChatAssetDrafts } from './asset-draft';
import { enterComposerText } from './composer.testing';
import { offerContext } from './context-draft';
import { GameConversation } from './GameConversation';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));

const messages = '/games/g_1/conversation/messages?branch=main';
const key = editorAssetDraftKey('g_1', 'main');
const at = '2027-01-02T09:00:00.000Z';
type Post = { requestId: string; message: string; attachments?: string[] };
const stored = (id: string, name: string) => ({
  ...{ id, kind: 'image' as const, name, mime: 'image/webp' as const, bytes: 3, url: `/uploads/${id}` },
});

const view = new File(['now'], 'game-view.webp', { type: 'image/webp' });
const take = vi.fn(async (): Promise<File | undefined> => view);
let uploads: string[] = [];
let posts: Post[] = [];
/** What the server says to an upload and to a message, where it is not yes. */
let refuse: { upload?: (name: string) => unknown; post?: () => unknown } = {};
let stop = () => {};

beforeEach(() => {
  queryClient.clear();
  resetChatAssetDrafts();
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => 'blob:local');
  URL.revokeObjectURL = vi.fn();
  [uploads, posts, refuse] = [[], [], {}];
  take.mockReset().mockResolvedValue(view);
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}&after=`)) return { messages: [], nextAfter: 0, takes: ['context'] };
    if (path === '/games/g_1/conversation/uploads?branch=main') {
      const { name } = init!.body as File;
      uploads.push(name);
      const refusal = refuse.upload?.(name);
      if (refusal) throw refusal;
      return stored(`up_${name}`, name);
    }
    if (path === messages && init?.method === 'POST') {
      const post = init.json as Post;
      posts.push(post);
      const refusal = refuse.post?.();
      if (refusal) throw refusal;
      const rest = { proposal: null, jobId: null, admissionError: null, stopJobId: null };
      const attachments = (post.attachments ?? []).map((id) => stored(id, id.slice(3)));
      return { ...{ seq: 1, id: 'turn_1', sentAt: at, reply: 'On it.', repliedAt: at }, ...rest, ...post, attachments };
    }
    throw new Error(`Unexpected request ${path}`);
  });
  stop = offerContext(key, {
    chips: [
      { part: 'selected', label: 'Goblin', state: 'goblin' },
      { part: 'picture', label: 'Picture', image: 'blob:chip', state: 'picture' },
    ],
    read: () => ({ v: 1, rev: 1, mode: 'edit' }) as never,
    picture: take,
  });
});
afterEach(() => stop());

async function open() {
  render(
    <QueryClientProvider client={queryClient}>
      <GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Remove Picture' })).toBeVisible();
  return document.querySelector<ComposerElement>('aiur-composer')!;
}
const say = (words: string) => act(async () => void fireEvent.click(enterComposerText(words)));
const limit = (error: string) => new ApiError(429, { error, retryAfter: 600 });

it('goes with the message as game-view.webp and is there in the conversation', async () => {
  await open();
  await say('Make it bigger');
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(uploads).toEqual(['game-view.webp']);
  expect(posts).toMatchObject([{ message: 'Make it bigger', attachments: ['up_game-view.webp'] }]);
  expect(screen.getByRole('img', { name: 'game-view.webp' })).toBeVisible();
});

it("comes after the person's own pictures, and waits for them", async () => {
  const composer = await open();
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  enterComposerText('Like this');
  fireEvent.change(picker, { target: { files: [new File(['png'], 'shot.png', { type: 'image/png' })] } });
  await waitFor(() => expect(composer.attachments).toHaveLength(1));
  await act(async () => void (await composer.send()));
  expect(uploads).toEqual(['shot.png', 'game-view.webp']);
  expect(posts[0]!.attachments).toEqual(['up_shot.png', 'up_game-view.webp']);
});

it.each([429, 413, 500])('is left out where its upload is refused (%i), and nobody is told', async (status) => {
  refuse.upload = () => (status === 429 ? limit('conversation_upload_limit') : new ApiError(status, { error: 'no' }));
  const composer = await open();
  await say('Make it bigger');
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(uploads).toEqual(['game-view.webp']);
  expect(posts).toHaveLength(1);
  expect(posts[0]).not.toHaveProperty('attachments');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(composer.value).toBe('');
});

it('lets the message go without one that never came, once, and shows the words meanwhile', async () => {
  let none!: (file: undefined) => void;
  take.mockReturnValue(new Promise((resolve) => (none = resolve)));
  const composer = await open();
  await say('Make it bigger');
  expect(composer.value).toBe('');
  expect(screen.getByText('Make it bigger')).toBeVisible();
  expect(posts).toEqual([]);
  await act(async () => none(undefined));
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(uploads).toEqual([]);
  expect(posts).toHaveLength(1);
  expect(posts[0]).not.toHaveProperty('attachments');
});

it('is neither taken nor uploaded once it was taken off', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Picture' }));
  expect(screen.queryByRole('button', { name: 'Remove Picture' })).toBeNull();
  await say('Make it bigger');
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(take).not.toHaveBeenCalled();
  expect(uploads).toEqual([]);
  expect(posts[0]).not.toHaveProperty('attachments');
});

it('does not come back into the box with words that were refused', async () => {
  refuse.post = () => limit('conversation_message_limit');
  const composer = await open();
  await say('Make it bigger');
  await waitFor(() => expect(composer.value).toBe('Make it bigger'));
  expect(composer.attachments).toEqual([]);
  expect(screen.getByRole('button', { name: 'Remove Picture' })).toBeVisible();
});

it('is the same one again when the message is sent again', async () => {
  let isDown = true;
  refuse.post = () => (isDown ? new ApiError(503, { error: 'down' }) : undefined);
  await open();
  await say('Make it bigger');
  const retry = await screen.findByRole('button', { name: 'Retry message' });
  /* The words are kept for a reload, as those of any message without pictures of one's own. */
  expect(JSON.stringify(localStorage)).toContain('Make it bigger');
  isDown = false;
  await act(async () => void fireEvent.click(retry));
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(take).toHaveBeenCalledTimes(1);
  expect(uploads).toEqual(['game-view.webp']);
  expect(posts.map(({ attachments }) => attachments)).toEqual([['up_game-view.webp'], ['up_game-view.webp']]);
  expect(new Set(posts.map(({ requestId }) => requestId)).size).toBe(1);
});
