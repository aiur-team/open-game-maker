import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { ApiError, type ApiInit } from '../../lib/api/client';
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
};
const proposal: GameConversationTurn = {
  ...answer,
  message: 'Add a door',
  reply: 'I can add a door. Should I queue that change?',
  proposal: { kind: 'feature', complexity: 2, plan: buildChatJob().plan },
};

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
  const { container } = render(
    <GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" onReply={onReply} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  expect(composer.shadowRoot?.querySelector('[part="attach"]')).toHaveAttribute('hidden');
  expect(composer.adapters.upload).toBeUndefined();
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

it('shows a queue action for a proposal and opens the existing job only after confirmation', async () => {
  let current = proposal;
  let attempts = 0;
  const onOpenJob = vi.fn();
  api.mockReset().mockImplementation(async (path, init) => {
    if (path.startsWith(`${messages}?branch=main&after=`)) return { messages: [current], nextAfter: 1 };
    if (path !== `${messages}/${proposal.id}/confirm?branch=main` || init?.method !== 'POST')
      throw new Error(`Unexpected request ${path}`);
    attempts += 1;
    if (attempts === 1) {
      current = { ...proposal, admissionError: 'allowance_exceeded' };
      throw new ApiError(402, { error: 'allowance_exceeded' });
    }
    current = { ...proposal, jobId: 'j_queued' };
    return current;
  });
  render(<GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" onOpenJob={onOpenJob} />);
  const queue = await screen.findByRole('button', { name: 'Queue change' });
  const queued = { name: 'Open queued work: Add the moonlit door' };
  expect(screen.queryByRole('button', queued)).toBeNull();
  expect(api.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);

  fireEvent.click(queue);
  expect(await screen.findByText('The change could not be queued.')).toBeVisible();
  expect(screen.queryByRole('button', queued)).toBeNull();
  await waitFor(() => expect(queue).not.toBeDisabled());
  fireEvent.click(queue);
  fireEvent.click(await screen.findByRole('button', queued));
  expect(onOpenJob).toHaveBeenCalledWith('j_queued');
  expect(api.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([
    [`${messages}/${proposal.id}/confirm?branch=main`, expect.objectContaining({ reauthenticate: true })],
    [`${messages}/${proposal.id}/confirm?branch=main`, expect.objectContaining({ reauthenticate: true })],
  ]);
});

it('offers no work control in a player conversation even if a proposal appears in history', async () => {
  api.mockReset().mockResolvedValue({ messages: [proposal], nextAfter: 1 });
  render(<GameConversation gameId="g_1" viewerId="player" title="Forest" />);

  expect(await screen.findByText(proposal.reply!)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Queue change' })).toBeNull();
  await waitFor(() => expect(api).toHaveBeenCalledWith(`${messages}?after=0`, expect.any(Object)));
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
