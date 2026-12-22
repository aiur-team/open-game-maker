import type { AiurComposer } from '@aiur/conversation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { editorAssetDraftKey, resetChatAssetDrafts, stageChatAssets } from '../../features/build-chat/asset-draft';
import { enterComposerText } from '../../features/build-chat/composer.testing';
import type { GameConversationTurn } from '../../features/build-chat/useGameConversation';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { ApiError, type ApiInit } from '../../lib/api/client';
import { GameEditWorkspace } from './EditWorkspace';

type Sent = { requestId: string; message: string; view?: { scene?: string } };
const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

beforeEach(() => vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1'));
afterEach(() => {
  vi.unstubAllEnvs();
  resetChatAssetDrafts();
});

const gravestone = { id: 'map/crypt/gravestone', name: 'Gravestone' };
const reference = 'Asset IDs: ["map/crypt/gravestone"]\nAsset names: ["Gravestone"]';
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

const noMessages = (): Promise<unknown> => Promise.resolve({ messages: [], nextAfter: 0 });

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
  const { container } = render(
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
    open: (scene?: string) => (view!.current = scene === undefined ? undefined : { scene }),
    attached: () => screen.queryByLabelText('Tagged assets')?.textContent,
    async send(text: string) {
      await waitFor(() => expect(box.disabled).toBe(false));
      fireEvent.click(enterComposerText(text, container));
      await waitFor(() => expect(box.value).toBe(''));
    },
  };
}

it('sends what was attached in the editor once, by name and id, with the id of the open scene', async () => {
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
    view: { scene: 'scene-1' },
  });
  /* It is part of the message now, by the name the creator knows, and not in the box while the agent thinks. */
  expect(attached()).toBeUndefined();
  expect(screen.getByText('Make this one twice as tall')).toBeVisible();
  expect(screen.getByRole('listitem')).toHaveTextContent(/^Gravestone$/u);
  expect(document.body).not.toHaveTextContent('Asset IDs');

  await act(async () => answer());
  expect(await screen.findByText('On it.')).toBeVisible();
  open();
  await send('Thank you');
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({ requestId: expect.any(String), message: 'Thank you' });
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

it('shows nothing of it to a viewer whom the server does not let into the chat', async () => {
  const refused = () => Promise.reject(new ApiError(403, { error: 'conversation_owner_only' }));
  const { sent, box, attached } = openEditor(refused, refused);
  attach('g_1');
  await waitFor(() => expect(box).toHaveAttribute('disabled'));
  expect(attached()).toBeUndefined();
  expect(sent).toEqual([]);
});

it('leaves words that only look like such a message as they are', async () => {
  const { send } = openEditor(async (message) => reply(message));
  await send('Asset IDs: [1]\nAsset names: [oops]\nHello');
  expect(await screen.findByText(/^Asset IDs: \[1\]\s+Asset names: \[oops\]\s+Hello$/u)).toBeVisible();
});

it('shows a reply as its quote, its words and the name of what was attached', async () => {
  const stored = `Reply to [message%3A7]\n> Which one?\n\n${reference}\n\nThis one`;
  const history = async () => ({ messages: [reply({ requestId: 'stored', message: stored })], nextAfter: 1 });
  openEditor(async (message) => reply(message), history);
  expect(await screen.findByText('This one')).toBeVisible();
  expect(screen.getByRole('listitem')).toHaveTextContent(/^Gravestone$/u);
  expect(document.body).toHaveTextContent('Which one?');
  expect(document.body).not.toHaveTextContent(/Asset IDs|Reply to \[/u);
});
