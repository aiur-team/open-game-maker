import type { AiurComposer } from '@aiur/conversation';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { enterComposerText } from '../features/build-chat/composer.testing';
import { openConversation, useConversation } from '../features/build-chat/conversation';
import { buildChatJob } from '../features/build-chat/test-fixtures';
import { inCall, startCall, voice, voiceToken } from '../features/build-chat/voice-call.testing';
import { closeThread, openThread } from '../features/executor-thread/thread';
import { GameMenuProvider } from './GameMenu';
import { queryClient } from './query';
import { StudioMenu } from './StudioMenu';
import { loadAllWindows } from '../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('@ogm/voice-client', async (original) => ({
  ...(await original<typeof import('@ogm/voice-client')>()),
  ...(await import('../features/build-chat/voice-call.testing')).voiceClient,
}));
vi.mock('../features/build-chat/stream', async (original) => ({
  ...(await original<typeof import('../features/build-chat/stream')>()),
  subscribeChat: () => () => undefined,
}));

type Answer = () => Promise<Response>;
const says =
  (body: object | null, status = 200): Answer =>
  async () =>
    Response.json(body, { status });
const refused = (status: number) => says({ error: 'refused' }, status);
const lost: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const noAnswer: Answer = () => new Promise(() => {});
/** The app asks once more after most failures, and by then the connection may be gone. */
const refusedThenLost = (status: number): Answer => {
  let asked = 0;
  return () => (asked++ ? lost : refused(status))();
};

const own = { id: 'g_own', title: 'Goblin Cellar', ownerId: 'owner', slug: null };
const second = { id: 'g_second', title: 'Lantern Bay', ownerId: 'owner', slug: null };
const theirs = { id: 'g_theirs', title: 'Moon Gate', ownerId: 'somebody else', slug: null };
const account = { user: { id: 'owner' }, capability: 'creator', platformRole: 'admin', commandOwner: true };
const asPlayer = { capability: 'player', platformRole: 'none', commandOwner: false };

/** Who this browser is signed in as, what the API answers by path, and what it does to every request in a gap. */
let signedIn: string | null;
let answers: Record<string, Answer>;
let gap: Answer | undefined;
let asked: number;
beforeEach(() => {
  vi.useFakeTimers();
  asked = 0;
  signedIn = 'owner';
  gap = undefined;
  const task = { aiurIssueNumber: 57 };
  answers = {
    '/me': says(account),
    '/me/review-games': says({ games: [own, theirs] }),
    '/me/executor/thread': says({ source: 'on' }),
    '/me/executor/thread/messages?after=0': says({ messages: [], next_after: 0, queued: [] }),
    '/games': says({ games: [own, second] }),
    '/jobs?gameId=g_own': says({ jobs: [buildChatJob({ ...task, id: 'j_own', gameId: own.id, creatorId: 'owner' })] }),
    '/jobs?gameId=g_second': says({ jobs: [] }),
    '/jobs/j_theirs': says(
      buildChatJob({ ...task, id: 'j_theirs', gameId: theirs.id, creatorId: 'somebody else' }) as object,
    ),
    '/voice/token': says(voiceToken),
    ...Object.fromEntries(
      [own, theirs].map(({ id }) => [`/games/${id}/tickets/57/conversation`, says({ messages: [] })]),
    ),
  };
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      close = async () => {};
    },
  );
  vi.stubGlobal('fetch', async (input: unknown) => {
    const { pathname, search } = new URL(String(input), location.origin);
    // An app that asks without a pause would never let its test end.
    if (++asked > 1_000) return lost();
    if (gap) return gap();
    if (pathname === '/auth/get-session')
      return Response.json(signedIn && { user: { id: signedIn }, session: { id: `session of ${signedIn}` } });
    return (answers[pathname.replace('/api/v1', '') + search] ?? says({}))();
  });
});
afterEach(async () => {
  expect(asked).toBeLessThan(1_000);
  // The sign-in library remembers the session for the next test.
  inAnotherTab('owner');
  await wait(1_000);
  act(() => {
    useConversation.setState({ jobId: undefined });
    closeThread();
  });
  cleanup();
  queryClient.clear();
  focusManager.setFocused(undefined);
  // The sign-in library lets go of the session a second after its last reader; the shared setup waits for that.
  await vi.advanceTimersByTimeAsync(2_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Long enough for two rounds of every check, and somebody who puts the tab away and comes back to it. */
const twoRounds = async () => {
  await wait(65_000);
  act(() => focusManager.setFocused(false));
  await wait(12_000);
  act(() => focusManager.setFocused(true));
  await wait(25_000);
};
/** Another tab signs out, or in as somebody else. The sign-in library tells this tab through the browser's storage. */
const inAnotherTab = (user: string | null) => {
  signedIn = user;
  answers['/me'] = user
    ? says({ ...account, platformRole: 'none', commandOwner: false, user: { id: user } })
    : refused(401);
  const newValue = JSON.stringify({ event: 'session', data: { trigger: 'signout' } });
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'better-auth.message', newValue })));
};

const chats = {
  'their own task': () => openConversation('j_own'),
  "somebody else's task": () => openConversation('j_theirs'),
  'the agent': () => openThread(),
};
type Chat = keyof typeof chats;
const composer = () => document.querySelector<AiurComposer>('[role="dialog"] aiur-composer');

async function openMenu() {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await wait(3_000);
}
/** Opens a chat, starts talking and leaves a message half written. */
async function talkTo(chat: Chat) {
  await openMenu();
  act(chats[chat]);
  await wait(3_000);
  await startCall(composer()!, () => wait(500));
  enterComposerText('Make the gate taller', composer()!.parentElement!);
  return whatIsLeft();
}
const whatIsLeft = () => ({
  chat: composer(),
  text: composer()?.shadowRoot!.querySelector('textarea')?.value,
  talking: inCall(composer()),
  ended: voice.ended,
});

const everyChat = Object.keys(chats) as Chat[];
const gaps: [string, Answer][] = [
  ['the connection is lost', lost],
  ['the server fails', refused(500)],
  ['a restarting server is behind its proxy', async () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
  ['nothing answers', noAnswer],
];
it.each(everyChat.flatMap((chat) => gaps.map(([what, answer]) => [chat, what, answer] as const)))(
  'keeps the chat with %s, its text and its call while %s',
  async (chat, _what, answer) => {
    const before = await talkTo(chat);
    expect(before).toMatchObject({ text: 'Make the gate taller', talking: true, ended: 0 });
    gap = answer;
    await twoRounds();
    expect(whatIsLeft()).toEqual(before);
    gap = undefined;
    await twoRounds();
    expect(whatIsLeft()).toEqual(before);
  },
);

it('keeps a chat when the second try corrects a refused first one', async () => {
  const before = await talkTo('their own task');
  let tries = 0;
  answers['/me'] = () => (tries++ ? says(account) : refused(404))();
  await twoRounds();
  expect(whatIsLeft()).toEqual(before);
});

it('keeps their own task while only the list of its game gets no answer', async () => {
  const before = await talkTo('their own task');
  answers['/jobs?gameId=g_own'] = lost;
  await twoRounds();
  expect(whatIsLeft()).toEqual(before);
});

it("keeps somebody else's task while its read asks to confirm the sign-in, and gets no answer after that", async () => {
  const before = await talkTo("somebody else's task");
  answers['/jobs/j_theirs'] = says({ error: 'fresh_sign_in_required' }, 401);
  await twoRounds();
  expect(whatIsLeft()).toEqual(before);
  answers['/jobs/j_theirs'] = lost;
  await twoRounds();
  expect(whatIsLeft()).toEqual(before);
});

it("asks for somebody else's task again after a gap, so it hears that the task is gone", async () => {
  const before = await talkTo("somebody else's task");
  answers['/jobs/j_theirs'] = lost;
  await twoRounds();
  expect(whatIsLeft()).toEqual(before);
  answers['/jobs/j_theirs'] = refused(404);
  await wait(31_000);
  expect(whatIsLeft()).toMatchObject({ chat: null, ended: 1 });
});

const refusals: [string, () => void][] = [
  ['the account is refused (401)', () => void (answers['/me'] = refused(401))],
  ['the account is refused (403)', () => void (answers['/me'] = refused(403))],
  ['the account is refused as the connection goes', () => void (answers['/me'] = refusedThenLost(404))],
  ['the account becomes a player', () => void (answers['/me'] = says({ ...account, ...asPlayer }))],
  ['another tab signs out', () => inAnotherTab(null)],
  ['another tab signs in as somebody else', () => inAnotherTab('somebody else')],
];
it.each(everyChat.flatMap((chat) => refusals.map(([what, refuse]) => [chat, what, refuse] as const)))(
  'closes the chat with %s and ends its call when %s, and a gap after that brings nothing back',
  async (chat, _what, refuse) => {
    expect(await talkTo(chat)).toMatchObject({ talking: true, ended: 0 });
    refuse();
    await wait(33_000);
    expect(whatIsLeft()).toMatchObject({ chat: null, ended: 1 });
    gap = lost;
    await twoRounds();
    expect(whatIsLeft()).toMatchObject({ chat: null, ended: 1 });
  },
);

it.each([
  ['the games to review are refused', () => void (answers['/me/review-games'] = refused(403))],
  ['the game leaves that list', () => void (answers['/me/review-games'] = says({ games: [own] }))],
  ['the task itself is refused', () => void (answers['/jobs/j_theirs'] = refused(404))],
])("closes somebody else's task and ends its call when %s", async (_what, refuse) => {
  expect(await talkTo("somebody else's task")).toMatchObject({ talking: true, ended: 0 });
  refuse();
  await twoRounds();
  expect(whatIsLeft()).toMatchObject({ chat: null, ended: 1 });
  gap = lost;
  await twoRounds();
  expect(whatIsLeft()).toMatchObject({ chat: null, ended: 1 });
});

it.each(everyChat)('does not open the chat with %s before the account was ever confirmed', async (chat) => {
  answers['/me'] = lost;
  await openMenu();
  act(chats[chat]);
  await twoRounds();
  expect(composer()).toBeNull();
});
