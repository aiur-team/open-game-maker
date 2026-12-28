import type { AiurComposer } from '@aiur/conversation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorContext } from '@ogm/contracts/browser';

import {
  claimChatAssets,
  editorAssetDraftKey,
  readChatAssets,
  resetChatAssetDrafts,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import { enterComposerText } from '../../features/build-chat/composer.testing';
import { offerContext, takeContext, type ContextPart } from '../../features/build-chat/context-draft';
import type { GameConversationTurn } from '../../features/build-chat/useGameConversation';
import { ApiError, type ApiInit } from '../../lib/api/client';
import { GameEditWorkspace } from './EditWorkspace';

type Sent = { requestId: string; message: string; context?: EditorContext };
const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  act(() => {
    takeContext(editorAssetDraftKey('g_1', 'main')).goes();
    editorCloses();
  });
  resetChatAssetDrafts();
});

const gravestone = { id: 'map/crypt/gravestone', name: 'Gravestone' };
const reference = 'Asset IDs: ["map/crypt/gravestone"]';
/** What every button in the editor that attaches something does with it. */
const attach = (gameId: string) => act(() => stageChatAssets(editorAssetDraftKey(gameId, 'main'), [gravestone]));

let editorCloses = () => {};
const contextOf = (id: string): EditorContext => ({
  ...{ v: 1, rev: 4, build: 'b_1', mode: 'edit', panel: 'map/crypt', scene: 'scene-1' },
  selected: [{ mark: 1, canvas: 'scene', id, kind: 'cross' }],
});
/** The editor has this thing selected, as its own layer says it. */
const select = (id: string) =>
  act(() => {
    editorCloses();
    editorCloses = offerContext(editorAssetDraftKey('g_1', 'main'), {
      chips: [{ part: 'selected', label: `Cross ${id}`, asset: `map/crypt/${id}`, state: id }],
      read: (without: ReadonlySet<ContextPart>) => {
        const { selected, ...context } = contextOf(id);
        return without.has('selected') ? context : { ...context, selected };
      },
    });
  });
const selected = () => screen.queryByLabelText('From the editor')?.textContent;

const reply = (sent: Sent): GameConversationTurn => {
  const at = '2026-12-22T18:00:00.000Z';
  return {
    ...{ seq: 1, id: `turn_${sent.requestId}`, requestId: sent.requestId, message: sent.message, sentAt: at },
    ...{ reply: 'On it.', repliedAt: at, proposal: null, jobId: null, admissionError: null, stopJobId: null },
    attachments: [],
  };
};

const noMessages = (): Promise<unknown> => Promise.resolve({ messages: [], nextAfter: 0, takes: ['context'] });
/** The server that does not know of a context, and refuses a whole message with one. */
const olderServer = (): Promise<unknown> => Promise.resolve({ messages: [], nextAfter: 0 });

/** A game's editor beside its owner's chat. `answer` is what the server says to a message, `history` to a read. */
function openEditor(answer: (sent: Sent) => Promise<GameConversationTurn>, history = noMessages) {
  const sent: Sent[] = [];
  api.mockReset().mockImplementation(async (path, init) => {
    if (!path.startsWith('/games/g_1/conversation/messages?branch=main')) throw new ApiError(503, {});
    if (init?.method !== 'POST') return history();
    sent.push(init.json as Sent);
    return answer(init.json as Sent);
  });
  const { container, unmount } = render(
    <QueryClientProvider client={new QueryClient()}>
      <GameEditWorkspace
        editing
        shell
        game={<div />}
        conversation={{ gameId: 'g_1', branchId: 'main', title: 'Cellar', reading: 'inline', onAdmitted: vi.fn() }}
      />
    </QueryClientProvider>,
  );
  const box = container.querySelector<AiurComposer>('aiur-composer')!;
  return {
    sent,
    box,
    unmount,
    attached: () => screen.queryByLabelText('Tagged assets')?.textContent,
    async send(text: string) {
      await waitFor(() => expect(box.disabled).toBe(false));
      fireEvent.click(enterComposerText(text, container));
      await waitFor(() => expect(box.value).toBe(''));
    },
  };
}

it('sends what was attached in the editor once, by id, with what the editor has open', async () => {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const { sent, attached, send } = openEditor((message) => answered.then(() => reply(message)));
  select('a');
  attach('g_1');
  expect(attached()).toBe('Gravestone');

  await send('Make this one twice as tall');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({
    requestId: expect.any(String),
    message: `${reference}\n\nMake this one twice as tall`,
    context: contextOf('a'),
  });
  /* It is part of the message now, and not in the box, where it could be sent a second time. */
  expect(attached()).toBeUndefined();

  await act(async () => answer());
  expect(await screen.findByText('On it.')).toBeVisible();
  act(() => editorCloses());
  await send('Thank you');
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({ requestId: expect.any(String), message: 'Thank you' });
});

// The app can be newer than the server for a while.
it('sends and shows no context while the server does not take one', async () => {
  const { sent, send } = openEditor(async (message) => reply(message), olderServer);
  select('a');
  await send('Make this one twice as tall');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.context).toBeUndefined();
  expect(selected()).toBeUndefined();
});

// What a person takes off must not go out, and only from this message.
it('leaves out a part that was taken off, for one message', async () => {
  const { sent, send } = openEditor(async (message) => reply(message));
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  fireEvent.click(screen.getByRole('button', { name: 'Remove Cross a' }));
  expect(selected()).toBeUndefined();
  await send('Hello');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.context).toMatchObject({ scene: 'scene-1' });
  expect(sent[0]!.context).not.toHaveProperty('selected');
  expect(selected()).toBe('Cross a');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Cross a' }));
  select('b');
  expect(selected()).toBe('Cross b');
});

it('shows a selected thing that is attached too only once', async () => {
  openEditor(async (message) => reply(message));
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  act(() => stageChatAssets(editorAssetDraftKey('g_1', 'main'), [{ id: 'map/crypt/a', name: 'Cross a' }]));
  expect(selected()).toBeUndefined();
});

it('is no message by itself', async () => {
  const { sent, box } = openEditor(async (message) => reply(message));
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  fireEvent.keyDown(box.shadowRoot!.querySelector('textarea')!, { key: 'Enter' });
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Send tagged assets' })).toBeNull();
  expect(sent).toEqual([]);
});

// What was taken off and never went out must not slip into the next try.
it('keeps a part off when its message is refused and comes back', async () => {
  let refuse!: () => void;
  const refusal = new Promise<never>((_, reject) => {
    refuse = () => reject(new ApiError(429, { error: 'rate_limited' }));
  });
  const { sent, box, send } = openEditor(() => refusal);
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  fireEvent.click(screen.getByRole('button', { name: 'Remove Cross a' }));
  await send('Hello');
  await waitFor(() => expect(sent).toHaveLength(1));
  await act(async () => refuse());
  await waitFor(() => expect(box.value).toBe('Hello'));
  expect(selected()).toBeUndefined();
});

it('takes it off again, and never sends it with another game’s message', async () => {
  const { sent, attached, send } = openEditor(async (message) => reply(message));
  attach('g_2');
  expect(attached()).toBeUndefined();
  attach('g_1');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Gravestone' }));
  expect(attached()).toBeUndefined();
  await send('Hello');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.message).toBe('Hello');
});

it('is back in the box, once, when the message is refused', async () => {
  let refuse!: () => void;
  const refusal = new Promise<never>((_, reject) => {
    refuse = () => reject(new ApiError(429, { error: 'rate_limited' }));
  });
  const { sent, box, attached, send } = openEditor(() => refusal);
  attach('g_1');
  await send('Make this one twice as tall');
  await waitFor(() => expect(sent).toHaveLength(1));
  attach('g_1');
  await act(async () => refuse());
  await waitFor(() => expect(box.value).toBe('Make this one twice as tall'));
  expect(attached()).toBe('Gravestone');
});

it('sends a lost message again as it was, whatever is open and attached by then', async () => {
  let online = false;
  const { sent, attached, send } = openEditor(async (message) => {
    if (!online) throw new ApiError(504, {});
    return reply(message);
  });
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  attach('g_1');
  await send('Make this one twice as tall');
  const retry = await screen.findByRole('button', { name: 'Retry message' });
  select('b');
  attach('g_1');
  online = true;
  fireEvent.click(retry);
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(sent).toEqual([sent[0], sent[0]]);
  expect(sent[0]).toMatchObject({ message: expect.stringContaining(reference), context: contextOf('a') });
  expect(attached()).toBe('Gravestone');
});

it('keeps the ids and what was open with a lost message, through a new page', async () => {
  const lost = openEditor(async () => {
    throw new ApiError(504, {});
  });
  select('a');
  attach('g_1');
  await lost.send('Make this one twice as tall');
  await screen.findByRole('button', { name: 'Retry message' });
  lost.unmount();
  resetChatAssetDrafts();

  const next = openEditor(async (message) => reply(message));
  await waitFor(() => expect(next.box.disabled).toBe(false));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(next.sent).toEqual([lost.sent[0]]);
});

// The row and its Retry are there at once, and the server keeps what comes first.
it('waits for the history before it sends a kept message again', async () => {
  const lost = openEditor(async () => {
    throw new ApiError(504, {});
  });
  select('a');
  await waitFor(() => expect(selected()).toBe('Cross a'));
  await lost.send('Make this one twice as tall');
  await screen.findByRole('button', { name: 'Retry message' });
  lost.unmount();

  let read!: () => void;
  const reading = new Promise<void>((resolve) => (read = resolve));
  const next = openEditor(
    async (message) => reply(message),
    () => reading.then(noMessages),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Retry message' }));
  await act(async () => {});
  expect(next.sent).toEqual([]);
  await act(async () => read());
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(next.sent[0]!.context).toEqual(contextOf('a'));
});

it('gives a refused asset back to the box, to be taken off there', async () => {
  const { sent, box, attached, send } = openEditor(async (message) => {
    if (message.message.startsWith('Asset IDs')) throw new ApiError(422, { error: 'asset_not_allowed' });
    return reply(message);
  });
  attach('g_1');
  await send('Make this one twice as tall');
  await waitFor(() => expect(box.value).toBe('Make this one twice as tall'));
  expect(attached()).toBe('Gravestone');
  expect(screen.queryByRole('button', { name: 'Retry message' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Gravestone' }));
  await waitFor(() => expect(box.disabled).toBe(false));
  fireEvent.click(box.shadowRoot!.querySelector('[part="send"]')!);
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(sent[1]!.message).toBe('Make this one twice as tall');
});

it('never shows one account what another attached', () => {
  claimChatAssets('somebody else');
  stageChatAssets(editorAssetDraftKey('g_1', 'main'), [gravestone]);
  const { attached } = openEditor(async (message) => reply(message));
  expect(attached()).toBeUndefined();
  expect(readChatAssets(editorAssetDraftKey('g_1', 'main'))).toEqual([]);
});

it('takes a long message with something attached, as long as one without', async () => {
  const { sent, box, send } = openEditor(async (message) => reply(message));
  attach('g_1');
  await send('tall '.repeat(2_000).trim());
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.message.length).toBeGreaterThan(10_000);
  expect(box.value).toBe('');
});
