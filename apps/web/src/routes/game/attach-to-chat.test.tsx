import type { AiurComposer } from '@aiur/conversation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  claimChatAssets,
  editorAssetDraftKey,
  readChatAssets,
  resetChatAssetDrafts,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import { enterComposerText } from '../../features/build-chat/composer.testing';
import type { GameConversationTurn } from '../../features/build-chat/useGameConversation';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { ApiError, type ApiInit } from '../../lib/api/client';
import { GameEditWorkspace } from './EditWorkspace';

type Sent = { requestId: string; message: string; view?: { scene?: string; panel?: string } };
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
  resetChatAssetDrafts();
});

const gravestone = { id: 'map/crypt/gravestone', name: 'Gravestone' };
const reference = 'Asset IDs: ["map/crypt/gravestone"]';
/** What every button in the editor that attaches something does with it. */
const attach = (gameId: string) => act(() => stageChatAssets(editorAssetDraftKey(gameId, 'main'), [gravestone]));

const reply = (sent: Sent): GameConversationTurn => {
  const at = '2026-12-22T18:00:00.000Z';
  return {
    ...{ seq: 1, id: `turn_${sent.requestId}`, requestId: sent.requestId, message: sent.message, sentAt: at },
    ...{ reply: 'On it.', repliedAt: at, proposal: null, jobId: null, admissionError: null, stopJobId: null },
    attachments: [],
  };
};

const noMessages = (): Promise<unknown> => Promise.resolve({ messages: [], nextAfter: 0, takes: ['panel'] });
/** The server that does not know of panels, and refuses a whole message that names one. */
const olderServer = (): Promise<unknown> => Promise.resolve({ messages: [], nextAfter: 0 });

/** A game's editor beside its owner's chat. `answer` is what the server says to a message, `history` to a read. */
function openEditor(answer: (sent: Sent) => Promise<GameConversationTurn>, history = noMessages) {
  const sent: Sent[] = [];
  let view: ReturnType<typeof usePanelNavigation>['inView'];
  const Editor = () => ((view = usePanelNavigation().inView), null);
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
        editor={<Editor />}
        conversation={{ gameId: 'g_1', branchId: 'main', title: 'Cellar', reading: 'inline', onAdmitted: vi.fn() }}
      />
    </QueryClientProvider>,
  );
  const box = container.querySelector<AiurComposer>('aiur-composer')!;
  return {
    sent,
    box,
    unmount,
    open: (scene?: string) => (view!.current = scene === undefined ? undefined : { scene, panel: 'map/scenes' }),
    attached: () => screen.queryByLabelText('Tagged assets')?.textContent,
    async send(text: string) {
      await waitFor(() => expect(box.disabled).toBe(false));
      fireEvent.click(enterComposerText(text, container));
      await waitFor(() => expect(box.value).toBe(''));
    },
  };
}

it('sends what was attached in the editor once, by id, with the open scene and panel', async () => {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const { sent, open, attached, send } = openEditor((message) => answered.then(() => reply(message)));
  open('scene-1');
  attach('g_1');
  expect(attached()).toBe('Gravestone');

  await send('Make this one twice as tall');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({
    requestId: expect.any(String),
    message: `${reference}\n\nMake this one twice as tall`,
    view: { scene: 'scene-1', panel: 'map/scenes' },
  });
  /* It is part of the message now, and not in the box, where it could be sent a second time. */
  expect(attached()).toBeUndefined();

  await act(async () => answer());
  expect(await screen.findByText('On it.')).toBeVisible();
  open();
  await send('Thank you');
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({ requestId: expect.any(String), message: 'Thank you' });
});

it('names only the scene to a server that does not take a panel', async () => {
  const { sent, open, send } = openEditor(async (message) => reply(message), olderServer);
  open('scene-1');
  attach('g_1');
  await send('Make this one twice as tall');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.view).toStrictEqual({ scene: 'scene-1' });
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
  const { sent, open, attached, send } = openEditor(async (message) => {
    if (!online) throw new ApiError(504, {});
    return reply(message);
  });
  open('scene-1');
  attach('g_1');
  await send('Make this one twice as tall');
  const retry = await screen.findByRole('button', { name: 'Retry message' });
  open('scene-2');
  attach('g_1');
  online = true;
  fireEvent.click(retry);
  expect(await screen.findByText('On it.')).toBeVisible();
  expect(sent).toEqual([sent[0], sent[0]]);
  expect(sent[0]).toMatchObject({ message: expect.stringContaining(reference), view: { scene: 'scene-1' } });
  expect(attached()).toBe('Gravestone');
});

it('keeps the ids and what was open with a lost message, through a new page', async () => {
  const lost = openEditor(async () => {
    throw new ApiError(504, {});
  });
  lost.open('scene-1');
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
