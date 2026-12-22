import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useCreatorCommands } from '../commands-inbox/commands';
import { useThreadAccess } from '../executor-thread/thread';
import { BuildChatDock } from './BuildChatDock';
import { Chat } from './Chat';
import { useChatWork } from './chat-work';
import {
  attachImage,
  chatComposer,
  confirmSignIn,
  draftText,
  owner,
  posts,
  server,
  signInStep,
  stubApi,
  tapMicrophone,
} from './chat-confirmation.testing';
import { enterComposerText } from './composer.testing';
import { conversationJobQueryKey, openConversation } from './conversation';
import { useDock } from './dock';
import { JobConversationModal } from './JobConversationModal';
import { buildChatJob } from './test-fixtures';
import type { StreamedChatMessage } from './stream';
import type { GameConversationTurn } from './useGameConversation';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('./chat-confirmation.testing')).auth,
}));
const stream = vi.hoisted(() => ({ receive: undefined as ((message: StreamedChatMessage) => void) | undefined }));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat: (_id: string, _since: number, receive: (message: StreamedChatMessage, sequence: number) => void) => {
    stream.receive = (message) => receive(message, 1);
    return () => {};
  },
}));

const draft = 'Make the door creak';
const job = buildChatJob({ id: 'j_1', gameId: 'g_1', creatorId: owner.id });
const pages: Record<string, unknown> = {
  '/me': { user: owner, capability: 'creator', platformRole: 'admin' },
  '/me/review-games': { games: [{ id: 'g_1' }] },
  '/games': { games: [] },
  '/games/g_1/commands': { commands: [] },
  '/games/g_1/tickets/57/detail': { title: job.plan.title, status: 'working', media: [], timeline: [] },
  '/games/g_1/tickets/57/conversation': { messages: [] },
  '/jobs/j_1': job,
};
const sent = { id: 'm_1', job_id: 'j_1', at: '2026-12-21T00:00:00Z', actor: 'creator', kind: 'text', text: draft };

function openChat(props: Partial<Parameters<typeof Chat>[0]> = { job }, behind?: ReactNode) {
  const chat = (next: typeof props) => (
    <QueryClientProvider client={client}>
      <Chat onBack={() => {}} {...next} />
      {behind}
    </QueryClientProvider>
  );
  const client = new QueryClient();
  const view = render(chat(props));
  return { show: (next: typeof props) => view.rerender(chat(next)) };
}

/** A running task's chat whose sign-in goes missing once it is open. One that cannot open asks for it at once. */
async function openTaskChat() {
  server.proof = true;
  const chat = openChat();
  await screen.findByText('No messages yet.');
  server.proof = false;
  return chat;
}

beforeEach(() => {
  stubApi(
    ({ path }) => {
      if (path === '/jobs/j_1/chat') return sent;
      if (path === '/jobs/j_1/chat/attachments') return { id: 'a_1', kind: 'image', name: 'shot.png' };
      if (path === '/jobs') return { jobId: 'j_1', state: 'admitted' };
      return pages[path] ?? {};
    },
    { proof: false },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('confirms in the running task chat, keeps the draft and then sends it', async () => {
  await openTaskChat();
  fireEvent.click(enterComposerText(draft));
  expect(await screen.findByRole('heading', { name: 'Confirm your sign-in' })).toBeVisible();
  expect(draftText()).toBe(draft);
  // The message has not gone out, so the conversation does not show it as sent.
  expect(screen.getByRole('log')).not.toHaveTextContent(draft);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(screen.getByRole('log')).toHaveTextContent(draft));
  expect(posts('/jobs/j_1/chat').map(({ body }) => body)).toEqual([{ text: draft }, { text: draft }]);
  await waitFor(() => expect(draftText()).toBe(''));
  expect(signInStep()).toBeNull();
  expect(server.signInPage).toBe(0);
});

it('keeps an attached image through the confirmation', async () => {
  await openTaskChat();
  const file = await attachImage();
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(chatComposer().attachments).toEqual([{ name: file.name, file }]);
  expect(posts('/jobs/j_1/chat')).toHaveLength(0);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts('/jobs/j_1/chat')).toHaveLength(1));
  expect(posts('/jobs/j_1/chat')[0]!.body).toEqual({ text: draft, attachments: ['a_1'] });
  expect(posts('/jobs/j_1/chat/attachments').map(({ body }) => body)).toEqual([file, file]);
  await waitFor(() => expect(chatComposer().attachments).toHaveLength(0));
  expect(server.signInPage).toBe(0);
});

it('keeps the draft unsent when the confirmation is cancelled', async () => {
  await openTaskChat();
  fireEvent.click(enterComposerText(draft));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(chatComposer().disabled).toBe(false));
  expect(signInStep()).toBeNull();
  expect(draftText()).toBe(draft);
  expect(posts('/jobs/j_1/chat')).toHaveLength(1);
});

it('starts the task that a first message asks for once the sign-in is confirmed', async () => {
  const onAdmitted = vi.fn();
  openChat({ draft: { gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }, onAdmitted });
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(onAdmitted).toHaveBeenCalledExactlyOnceWith('j_1', expect.anything()));
  // The retry is the same request, so a job the first one had started would be found rather than repeated.
  const [refused, admitted] = posts('/jobs').map(({ body }) => body);
  expect(admitted).toEqual(refused);
  expect(server.signInPage).toBe(0);
});

it('starts the opening request after a cancelled confirmation, a retry and a second one', async () => {
  const onAdmitted = vi.fn();
  const openingRequest = { text: draft, summary: 'Creaking door', expectedUserId: owner.id };
  openChat({ draft: { gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }, openingRequest, onAdmitted });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(onAdmitted).toHaveBeenCalledExactlyOnceWith('j_1', expect.anything()));
  const requests = posts('/jobs').map(({ body }) => body);
  expect(requests).toHaveLength(3);
  expect(new Set(requests.map((body) => JSON.stringify(body))).size).toBe(1);
  expect(server.signInPage).toBe(0);
});

it('hands the draft to the finished task chat when the task ends during the confirmation', async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  const { show } = await openTaskChat();
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  show({ job: { ...job, state: 'done' } });
  await waitFor(() => expect(draftText()).toBe(draft));
  expect(signInStep()).toBeNull();
  expect(chatComposer().disabled).toBe(false);
  expect(posts('/jobs/j_1/chat')).toHaveLength(1);
});

it('asks for a refused microphone in the chat, sends nothing and keeps the draft', async () => {
  await openTaskChat();
  await waitFor(() => expect(chatComposer().adapters.dictation).toBeDefined());
  enterComposerText(draft);
  tapMicrophone();
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  expect(screen.queryByText(/Voice unavailable/u)).toBeNull();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe(draft);
  expect(posts('/jobs/j_1/chat')).toHaveLength(0);
  tapMicrophone();
  await waitFor(() => expect(posts('/voice/dictation-token')).toHaveLength(2));
  expect(signInStep()).toBeNull();
  expect(server.signInPage).toBe(0);
});

it('asks for a refused live call in the chat and has voice ready for the next tap', async () => {
  // A build without its task yet has no thread to read, so nothing asks before the call does.
  openChat({ job: { ...job, aiurIssueNumber: null } });
  await waitFor(() => expect(posts('/voice/token')).toHaveLength(1));
  await expect(chatComposer().adapters.voice!.start({ onEnd: () => {}, initialText: draft })).rejects.toMatchObject({
    status: 401,
  });
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  await waitFor(() => expect(posts('/voice/token').at(-1)!.refused).toBe(false));
  expect(posts('/jobs/j_1/chat')).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});

it('reads again after confirming only what was refused, so the game behind the chat keeps running', async () => {
  const design = vi.fn(async () => 'design');
  const started = [{ jobId: 'j_2' } as GameConversationTurn];
  const Behind = () => {
    // Like the game's design: it polls only until the first build, and reading it again restarts the game.
    useQuery({ queryKey: ['design'], queryFn: design, refetchInterval: () => false });
    const executor = useThreadAccess(owner.id, 'session');
    const { denied, isPending } = useCreatorCommands(owner.id, 'session');
    const work = useChatWork(started, owner.id).get('j_2');
    return <output>{`Executor ${executor}, commands ${!isPending && !denied}, work ${work && 'read'}`}</output>;
  };
  openChat({ job }, <Behind />);
  // The task's thread cannot be read either, so its chat asks at once.
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(screen.getByText('Executor false, commands false, work null')).toBeVisible();
  await confirmSignIn('Confirm');
  expect(await screen.findByText('Executor true, commands true, work read')).toBeVisible();
  expect(await screen.findByText('No messages yet.')).toBeVisible();
  expect(design).toHaveBeenCalledOnce();
});

it.each([
  { place: 'dock', chat: <BuildChatDock />, open: () => useDock.getState().openChat('j_1', []) },
  { place: 'job window', chat: <JobConversationModal />, open: () => openConversation('j_1') },
])('keeps the chat and its draft in the $place when reloading the task is refused', async ({ chat, open }) => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  stubApi(({ path }) => pages[path] ?? {}, { proof: true });
  const client = new QueryClient();
  open();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{chat}</MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(chatComposer()).not.toBeNull());
  const composer = chatComposer();
  enterComposerText(draft);
  const reads = () => server.requests.filter(({ path }) => path === '/jobs/j_1').length;
  const before = reads();
  server.proof = false;
  await act(async () => {
    await client.refetchQueries({ queryKey: conversationJobQueryKey('j_1') });
    // The page hears about the refusal a timer later.
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(reads()).toBeGreaterThan(before);
  expect(chatComposer()).toBe(composer);
  expect(draftText()).toBe(draft);
});

it('confirms in the dock when the task itself could not be read', async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  stubApi(({ path }) => pages[path] ?? {}, { proof: false });
  useDock.getState().openChat('j_1', []);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BuildChatDock />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await confirmSignIn('Confirm');
  await waitFor(() => expect(chatComposer()).not.toBeNull());
  expect(signInStep()).toBeNull();
  expect(server.signInPage).toBe(0);
});

it("confirms an answer to the agent's question without losing the draft", async () => {
  await openTaskChat();
  const command = {
    decision_id: 'd_1',
    question: 'Which door?',
    options: [{ id: 'iron', label: 'Iron' }],
    status: 'open',
  };
  act(() => stream.receive!({ ...sent, id: 'c_1', actor: 'agent', kind: 'command', command } as StreamedChatMessage));
  enterComposerText(draft);
  fireEvent.click(await screen.findByRole('button', { name: 'Iron' }));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  await confirmSignIn('Confirm and send');
  const answers = () => posts('/jobs/j_1/commands/c_1/answer').map(({ body }) => body);
  await waitFor(() => expect(answers()).toEqual([{ option_id: 'iron' }, { option_id: 'iron' }]));
  expect(draftText()).toBe(draft);
  expect(posts('/jobs/j_1/chat')).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});
