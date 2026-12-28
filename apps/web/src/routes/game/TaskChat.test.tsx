import type { MemberJob } from '@ogm/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { chatWorkQueryKey } from '../../features/build-chat/chat-work';
import { useConversation } from '../../features/build-chat/conversation';
import { editorAssetDraftKey, resetChatAssetDrafts, stageChatAssets } from '../../features/build-chat/asset-draft';
import { useDock } from '../../features/build-chat/dock';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import type { GameConversationTurn } from '../../features/build-chat/useGameConversation';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { ApiError } from '../../lib/api/client';
import { GameEditWorkspace } from './EditWorkspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../../features/build-chat/stream', async (original) => ({
  ...(await original<typeof import('../../features/build-chat/stream')>()),
  subscribeChat: () => () => {},
}));

beforeEach(() => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  useDock.getState().reset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetChatAssetDrafts();
});

/** The editor's own controls can fold the chat, as the map does. */
const Navs = () => <button onClick={usePanelNavigation().closeChat}>Fold the chat</button>;

/* Drafts outlive a closed chat, so every test has tasks of its own. */
const task = (changes: Partial<MemberJob>) => buildChatJob({ id: crypto.randomUUID(), gameId: 'g_1', ...changes });

/** The creator's request that started a task, in a private conversation. */
function asked({ id, plan }: MemberJob): GameConversationTurn {
  const at = '2026-12-22T11:00:00Z';
  return {
    ...{ seq: 1, id: `turn_${id}`, requestId: `request_${id}`, message: plan.title, sentAt: at, attachments: [] },
    ...{ reply: 'I can do that.', repliedAt: at, admissionError: null, stopJobId: null },
    ...{ proposal: { kind: 'feature', complexity: 2, plan }, jobId: id },
  };
}

/** The editor with its chat open, and a task running that the creator asked for in it. */
async function openEditor(changes: Partial<MemberJob> = {}, reads: Record<string, unknown> = {}) {
  let job: MemberJob | undefined = task(changes);
  const { id, plan } = job;
  /* What the creator asks for next, in the finished task's own chat. */
  const next = task({ plan: { ...plan, title: 'Paint the door red' } });
  api.mockReset().mockImplementation((path: string, request?: { method?: string }) => {
    if (request?.method === 'POST') return Promise.reject(new ApiError(401, { error: 'fresh_sign_in_required' }));
    if (path.startsWith('/games/g_1/conversation/messages'))
      return Promise.resolve({ messages: [asked(path.includes(`job=${id}`) ? next : job!)], nextAfter: 1 });
    if (path === `/jobs/${next.id}`) return Promise.resolve(next);
    if (path in reads) return Promise.resolve(reads[path]);
    if (path !== `/jobs/${id}`) return Promise.reject(new ApiError(503, {}));
    return job ? Promise.resolve(job) : Promise.reject(new ApiError(403, {}));
  });
  const queries = new QueryClient();
  const editor = (editing: boolean) => (
    <QueryClientProvider client={queries}>
      <GameEditWorkspace
        editing={editing}
        shell
        game={<button>Play or edit</button>}
        editor={<Navs />}
        conversation={{ gameId: 'g_1', branchId: 'main', title: 'Blobs', reading: 'inline', onAdmitted: vi.fn() }}
      />
    </QueryClientProvider>
  );
  const { container, rerender } = render(editor(true));
  /** The message boxes on screen. */
  const boxes = () => [...container.querySelectorAll('aiur-composer')].filter((box) => !box.closest('[style*="none"]'));
  const field = () => boxes()[0]!.shadowRoot!.querySelector('textarea')!;
  fireEvent.click(field());
  const line = await screen.findByRole('button', { name: /Building/u });
  return {
    line,
    boxes,
    field,
    placeholders: () => boxes().map((box) => box.getAttribute('placeholder')),
    title: () => screen.queryByRole('heading', { name: plan.title }),
    nextTitle: () => screen.queryByRole('heading', { name: next.plan.title }),
    type(text: string) {
      field().focus();
      fireEvent.input(field(), { target: { value: text } });
    },
    async open(title = plan.title) {
      const opener = await screen.findByRole('button', { name: /Building/u });
      opener.focus();
      fireEvent.click(opener);
      await screen.findByRole('heading', { name: title });
    },
    playAndReturn() {
      rerender(editor(false));
      rerender(editor(true));
    },
    /** What the server answers from now on; without anything, that the viewer may not read the task. */
    answer(next?: Partial<MemberJob>) {
      job = next && { ...job!, ...next };
      return act(() => queries.invalidateQueries({ queryKey: chatWorkQueryKey(id) }));
    },
  };
}
const sheet = () => document.getElementById('edit-chat')!;
const back = () => screen.getByRole('button', { name: 'Back' });

it.each([57, null])(
  'opens a task in the chat’s place, with one message box and a way back (number %s)',
  async (number) => {
    const chat = await openEditor({ aiurIssueNumber: number });
    chat.type('Make the goblins faster');
    await chat.open();

    expect(chat.title()).toBeVisible();
    expect(chat.placeholders()).toEqual([number ? 'Message the agent' : 'Message']);
    expect(chat.line).not.toBeVisible();
    expect(useDock.getState().view).toBe('collapsed');
    /* Kevin 2026-12-22: "replace message button with menu top right". The panel covers the page's own menu. */
    expect(screen.getByRole('link', { name: 'Menu' })).toBeVisible();
    /* The task's own header has the one way out. */
    expect(sheet()).toHaveClass('ticket-chat');
    expect(screen.queryByRole('button', { name: 'Minimise' })).toBeNull();
    expect(back()).toHaveFocus();

    fireEvent.click(back());
    expect(chat.title()).toBeNull();
    expect(chat.placeholders()).toEqual(['Ask for a change']);
    expect(chat.field()).toHaveValue('Make the goblins faster');
    expect(chat.line).toBeVisible();
    expect(chat.line).toHaveFocus();
    expect(sheet()).not.toHaveClass('ticket-chat');
    expect(screen.getByRole('button', { name: 'Minimise' })).toBeVisible();
  },
);

/* Kevin (#2956): wherever a task is opened, it has the same messages, details and requests. */
it('has the task’s request over its message box, and where the task stands on its own tab', async () => {
  const chat = await openEditor(
    { aiurIssueNumber: 57 },
    {
      '/games/g_1/commands': {
        commands: [
          {
            ...{ ticket: '57', job_id: null, command_id: 'c_1', decision_id: 'door', version: 1, title: 'Door' },
            ...{ question: 'Which door fits the cellar?', blocking: false, opened_at: '2026-12-22T11:00:00Z' },
            options: [
              { id: 'a', label: 'Oak' },
              { id: 'b', label: 'Iron' },
            ],
          },
        ],
      },
      '/games/g_1/tickets/57/conversation': { messages: [{ id: 'm_1', text: 'Now I am hanging the door.' }] },
      '/games/g_1/tickets/57/detail': {
        ...{ ticket: '57', title: 'Add a cellar door', status: 'working', activity: 'Turning the hinges' },
        ...{ running: true, media: [], timeline: [] },
      },
    },
  );
  await chat.open('Add a cellar door');
  expect(await screen.findByText('Now I am hanging the door.')).toBeVisible();
  expect(await screen.findByText('Which door fits the cellar?')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  expect(await screen.findByText('Turning the hinges')).toBeVisible();
  expect(back()).toBeVisible();
});

it('keeps a half-written message to the task, through Back and through folding', async () => {
  const chat = await openEditor();
  await chat.open();
  chat.type('Paint it red');
  fireEvent.click(back());
  expect(chat.field()).toHaveValue('');

  await chat.open();
  expect(chat.field()).toHaveValue('Paint it red');
  fireEvent.click(screen.getByRole('button', { name: 'Fold the chat' }));
  expect(sheet()).toHaveClass('library-composer');
  expect(chat.placeholders()).toEqual(['Ask for a change']);

  fireEvent.click(chat.field());
  expect(chat.title()).toBeNull();
  await chat.open();
  expect(chat.field()).toHaveValue('Paint it red');
});

it('has the task and its message still there after playing, and leaves the focus alone', async () => {
  const chat = await openEditor();
  await chat.open();
  chat.type('Paint it red');
  const play = screen.getByRole('button', { name: 'Play or edit' });
  play.focus();
  chat.playAndReturn();
  expect(await screen.findByRole('button', { name: 'Back' })).toBeVisible();
  expect(chat.field()).toHaveValue('Paint it red');
  expect(play).toHaveFocus();

  back().focus();
  fireEvent.click(back());
  expect(screen.getByRole('button', { name: 'Minimise' })).toHaveFocus();
});

it('keeps a message that waits for the creator to confirm the sign-in', async () => {
  const chat = await openEditor();
  await chat.open();
  const running = chat.boxes()[0]!;
  await chat.answer({ state: 'done' });
  await waitFor(() => expect(running).not.toBeInTheDocument());
  chat.type('Now make it creak');
  fireEvent.click(chat.boxes()[0]!.shadowRoot!.querySelector('[part="send"]')!);
  await screen.findByRole('group', { name: 'Confirm your sign-in' });
  chat.playAndReturn();
  expect(screen.queryByRole('group', { name: 'Confirm your sign-in' })).toBeNull();
  expect(chat.field()).toHaveValue('Now make it creak');
});

it('goes back on Escape, unless the message box or something else takes the key', async () => {
  const chat = await openEditor();
  await chat.open();
  chat.type('Paint it red');
  const box = chat.boxes()[0]!;
  box.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
  fireEvent.keyDown(box, { key: 'Escape' });
  fireEvent.keyDown(box, { key: 'Escape', isComposing: true });
  /* It ends a dictation before the key gets any further. */
  box.setAttribute('data-recording', '');
  box.addEventListener('keydown', () => box.removeAttribute('data-recording'), { once: true });
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(chat.title()).toBeVisible();

  fireEvent.keyDown(box, { key: 'Escape' });
  expect(chat.title()).toBeNull();
  expect(chat.line).toHaveFocus();
});

it('stays open when the task finishes, with the message and the focus where they were', async () => {
  const chat = await openEditor();
  await chat.open();
  chat.type('Paint it red');
  const running = chat.boxes()[0]!;
  await chat.answer({ state: 'done' });
  await waitFor(() => expect(running).not.toBeInTheDocument());

  expect(chat.title()).toBeVisible();
  expect(chat.boxes()).toHaveLength(1);
  expect(chat.field()).toHaveValue('Paint it red');
  expect(chat.boxes()[0]).toHaveFocus();

  /* The line that opened it is gone. */
  fireEvent.click(back());
  expect(chat.line).not.toBeInTheDocument();
  expect(chat.placeholders()).toEqual(['Ask for a change']);
  expect(screen.getByRole('button', { name: 'Minimise' })).toHaveFocus();
});

it('shows what a finished task’s chat starts in the same panel, and goes back one chat at a time', async () => {
  const chat = await openEditor();
  await chat.open();
  await chat.answer({ state: 'done' });
  await chat.open('Paint the door red');
  expect(chat.title()).toBeNull();
  expect(chat.boxes()).toHaveLength(1);
  expect(useConversation.getState().jobId).toBeUndefined();

  fireEvent.click(back());
  expect(chat.title()).toBeVisible();
  expect(back()).toHaveFocus();
  chat.type('Now make it creak');
  await chat.open('Paint the door red');
  fireEvent.click(screen.getByRole('button', { name: 'Fold the chat' }));
  expect(chat.placeholders()).toEqual(['Ask for a change']);
  expect(chat.title()).toBeNull();
  expect(chat.nextTitle()).toBeNull();
});

it('keeps the focus on Back when the task gets its number', async () => {
  const chat = await openEditor({ aiurIssueNumber: null });
  await chat.open();
  const before = back();
  await chat.answer({ aiurIssueNumber: 57 });
  await waitFor(() => expect(before).not.toBeInTheDocument());
  expect(back()).toHaveFocus();
});

it('goes back to the game’s chat when the task can no longer be read, and leaves the focus elsewhere alone', async () => {
  const chat = await openEditor();
  await chat.open();
  const fold = screen.getByRole('button', { name: 'Fold the chat' });
  fold.focus();
  await chat.answer();
  await waitFor(() => expect(chat.title()).toBeNull());
  expect(chat.placeholders()).toEqual(['Ask for a change']);
  expect(screen.getByRole('button', { name: 'Minimise' })).toBeVisible();
  expect(fold).toHaveFocus();
});

it('folds an open task away for something attached to the game’s chat, and keeps what was typed to it', async () => {
  const chat = await openEditor();
  await chat.open();
  chat.type('Half a thought');
  act(() => stageChatAssets(editorAssetDraftKey('g_1', 'main'), [{ id: 'map/crypt/gravestone', name: 'Gravestone' }]));
  expect(chat.title()).toBeNull();
  expect(screen.getByLabelText('Tagged assets')).toHaveTextContent('Gravestone');
  await chat.open();
  expect(chat.field()).toHaveValue('Half a thought');
  act(() => stageChatAssets(editorAssetDraftKey('g_1', 'main'), [{ id: 'map/crypt/gravestone', name: 'Gravestone' }]));
  expect(chat.title()).toBeNull();
});
