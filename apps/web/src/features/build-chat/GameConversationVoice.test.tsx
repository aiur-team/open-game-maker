import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { VoiceClientOptions } from '@ogm/voice-client';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';

import type { ControlDecl } from '@ogm/contracts/browser';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { designServer } from '../editor/session-test-fixtures';
import { agentsStartText } from '../energy/LimitReached';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { BuildChatDock } from './BuildChatDock';
import { offerContext } from './context-draft';
import { GameConversation } from './GameConversation';
import { chatWorkQueryKey } from './chat-work';
import { useDock } from './dock';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

const fake = vi.hoisted(() => ({
  api: vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>(),
  listeners: new Map<string, (frame: unknown) => void>(),
  speech: vi.fn(),
  cancelSpeech: vi.fn(),
  voiceOptions: undefined as VoiceClientOptions | undefined,
  recover: vi.fn(),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: fake.api,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('./jobs', async (original) => ({
  ...(await original<typeof import('./jobs')>()),
  useMyJobs: () => ({ jobs: [] }),
  useBudgetUnitLabel: () => 'Minerals',
}));
vi.mock('@ogm/voice-client', async (original) => ({
  ...(await original<typeof import('@ogm/voice-client')>()),
  unlockSpeech() {},
  Dictation: class {
    static isSupported() {
      return true;
    }
    on(name: string, listener: (frame: unknown) => void) {
      fake.listeners.set(name, listener);
      return () => fake.listeners.delete(name);
    }
    pressStart() {}
    pressEnd() {}
    cancel() {}
    setMuted() {}
  },
  VoiceClient: class {
    constructor(options: VoiceClientOptions) {
      fake.voiceOptions = options;
    }
    on(name: string, listener: (frame: unknown) => void) {
      fake.listeners.set(`voice:${name}`, listener);
      return () => fake.listeners.delete(`voice:${name}`);
    }
    async startFromGesture() {
      const token = fake.voiceOptions?.token;
      if (typeof token === 'function') await token();
    }
    end() {
      fake.listeners.get('voice:ended')?.({ reason: 'user_end' });
    }
    setMuted() {}
    playbackProgress() {
      return undefined;
    }
    recoverMicrophone = fake.recover;
  },
  speak: fake.speech,
}));

const messagePath = '/games/g_1/conversation/messages';
const at = '2026-12-21T20:00:00.000Z';
const owner = {
  gameId: 'g_1',
  viewerId: 'owner',
  branchId: 'main',
  title: 'Forest',
  dictationTarget: {
    kind: 'edit' as const,
    game_id: 'g_1',
    creator_id: 'owner',
    session_id: '29000000-0000-4000-8000-000000000001',
  },
};
let client: QueryClient;
const renderChat = (ui: ReactElement) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake.api.mockReset();
  fake.listeners.clear();
  fake.speech.mockReset().mockReturnValue({ cancel: fake.cancelSpeech });
  fake.cancelSpeech.mockClear();
});
afterEach(() => {
  client.clear();
  useDock.getState().reset();
  resetChatAssetDrafts();
  localStorage.clear();
  vi.unstubAllEnvs();
});

function fixtureReply(body: { requestId: string; message: string }): GameConversationTurn {
  return {
    ...body,
    id: body.requestId,
    seq: 1,
    sentAt: at,
    reply: 'Yes, I can hear you.',
    repliedAt: at,
    proposal: null,
    jobId: null,
    admissionError: null,
    stopJobId: null,
    attachments: [],
  };
}

function prepareReply(
  reply: (body: { requestId: string; message: string }) => Promise<GameConversationTurn>,
  threadPath = `${messagePath}?branch=main`,
) {
  fake.api.mockImplementation(async (path, init) => {
    if (path === '/voice/token') return { token: 'token', url: 'wss://example.test/ws/voice', expires_at: at };
    if (path === threadPath && init?.method === 'POST')
      return reply(init.json as { requestId: string; message: string });
    if (path.startsWith(`${threadPath}&after=`)) return { messages: [], nextAfter: 0, takes: ['context'] };
    if (path === '/jobs/j_1') return { ...buildChatJob(), id: 'j_1', state: 'admitted' };
    throw new Error(`Unexpected request ${path}`);
  });
}

/** `words` are what the microphone heard before the call. */
async function startCall(words = '', composer = document.querySelector<ComposerElement>('aiur-composer')!) {
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  const part = (name: string) => composer.shadowRoot!.querySelector<HTMLButtonElement>(`[part="${name}"]`)!;
  fireEvent.click(part('mic'));
  await waitFor(() => expect(part('voice')).toHaveAttribute('aria-label', 'Talk live'));
  expect(part('voice').hidden).toBe(false);
  fireEvent.click(part('voice'));
  act(() => fake.listeners.get('transcript')?.({ kind: 'final', text: words }));
  const live = await screen.findByRole('dialog', { name: 'Live voice' });
  act(() => fake.listeners.get('voice:state')?.({ state: 'listening', capabilities: { text: false } }));
  return live;
}

function utter(text: string, id = 'voice-turn-1') {
  act(() => fake.listeners.get('voice:transcript')?.({ v: 1, type: 'transcript', kind: 'final', text, turn_id: id }));
}

it('opens Talk live and speaks the exact saved private reply while ignoring repeated and empty turns', async () => {
  prepareReply(async (body) => fixtureReply(body));
  const sent = vi.fn();
  render(renderChat(<GameConversation {...owner} onSent={sent} />));
  const live = await startCall();
  expect(fake.voiceOptions?.target).toMatchObject({
    kind: 'game_conversation',
    branch_id: 'main',
    creator_id: 'owner',
  });
  expect(fake.voiceOptions?.playAgentAudio).toBe(false);
  utter('…', 'silence');
  utter('Can you hear me?');
  utter('Can you hear me?');
  // The shared live captions split spoken assistant text into animated word spans.
  await waitFor(() =>
    expect(live.querySelector('[data-speaker="assistant"]')).toHaveTextContent('Yes, I can hear you.'),
  );
  expect(within(live).getAllByText('Can you hear me?')).toHaveLength(1);
  expect(fake.api.mock.calls.filter(([, init]) => init?.method === 'POST' && init.expectedUserId === 'owner')).toEqual([
    [
      `${messagePath}?branch=main`,
      expect.objectContaining({ json: { message: 'Can you hear me?', requestId: expect.any(String) } }),
    ],
  ]);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(fake.speech).toHaveBeenCalledTimes(1);
  expect(fake.speech).toHaveBeenCalledWith('Yes, I can hear you.', expect.anything());
  fireEvent.click(within(live).getByRole('button', { name: 'End' }));
  expect(screen.queryByRole('dialog', { name: 'Live voice' })).not.toBeInTheDocument();
  expect(screen.getByText('Yes, I can hear you.')).toBeVisible();
  expect(fake.cancelSpeech).toHaveBeenCalledTimes(1);
});

// One utterance: a second one would start while the microphone listens again.
it('says what a spoken request changed right after the reply', async () => {
  const speed = { id: 'hero.speed', label: 'Speed', scope: 'global', path: '/globals/hero.speed', default: 3 };
  const controls = [{ ...speed, widget: { kind: 'slider', min: 0, max: 5, step: 0.5 } }] as ControlDecl[];
  const { store } = designServer({ schemaVersion: 1, globals: {}, entities: {} });
  const close = offerContext(editorAssetDraftKey('g_1', 'main'), {
    ...{ chips: [], read: () => ({ v: 1, rev: 1, build: 'b_1', mode: 'edit' }) },
    editor: { controls, sessionStore: store },
  });
  const change = [{ control: 'hero.speed', label: 'Speed', from: 3, times: 1.15 }];
  prepareReply(async (body) => ({ ...fixtureReply(body), reply: 'A bit faster.', change }));
  render(renderChat(<GameConversation {...owner} />));
  await startCall();
  utter('A bit faster');
  await waitFor(() => expect(fake.speech).toHaveBeenCalledWith('A bit faster. Speed 3 to 3.5.', expect.anything()));
  expect(fake.speech).toHaveBeenCalledOnce();
  close();
});

describe('what is attached and open in the editor', () => {
  const draftKey = editorAssetDraftKey('g_1', 'main');
  const attach = () => act(() => stageChatAssets(draftKey, [{ id: 'map/crypt/gravestone', name: 'Gravestone' }]));
  const context = { v: 1, rev: 1, build: 'b_1', mode: 'edit', scene: 'scene-1' } as const;
  let close = () => {};
  afterEach(() => close());
  function openChat(answer: Parameters<typeof prepareReply>[0]) {
    prepareReply(answer);
    close = offerContext(draftKey, { chips: [], read: () => context });
    render(renderChat(<GameConversation {...owner} />));
  }
  const sent = () =>
    fake.api.mock.calls.flatMap(([path, init]) =>
      path === `${messagePath}?branch=main` && init?.method === 'POST' ? [init.json] : [],
    );
  const words = (text: string) => ({ requestId: expect.any(String), message: text, context });
  const withThing = (text: string) => words(`Asset IDs: ["map/crypt/gravestone"]\n\n${text}`);

  it('goes with the words a call starts with, or with the next ones that are spoken, once', async () => {
    openChat(async (body) => fixtureReply(body));
    attach();
    const live = await startCall('Make this one taller');
    await waitFor(() => expect(sent()).toEqual([withThing('Make this one taller')]));
    expect(within(live).getByText('Make this one taller')).toBeInTheDocument();
    expect(live).not.toHaveTextContent('Asset');
    expect(readChatAssets(draftKey)).toEqual([]);

    utter('Thank you');
    attach();
    utter('And this one red', 'voice-turn-2');
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent().slice(1)).toEqual([words('Thank you'), withThing('And this one red')]);
  });

  it('waits for words when a call starts without any', async () => {
    openChat(async (body) => fixtureReply(body));
    attach();
    await startCall();
    expect(sent()).toEqual([]);
    utter('Make this one taller');
    await waitFor(() => expect(sent()).toEqual([withThing('Make this one taller')]));
  });

  it.each([
    ['stays in the box of a message that was refused', new ApiError(403, { error: 'forbidden' }), ['Gravestone'], 0],
    ['stays with a message that was lost, for its retry', new ApiError(504, {}), [], 1],
  ])('%s', async (_case, failure, left, retries) => {
    openChat(() => Promise.reject(failure));
    attach();
    await startCall();
    utter('Make this one taller');
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(readChatAssets(draftKey).map(({ name }) => name)).toEqual(left));
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Retry message' })).toHaveLength(retries));
  });
});

// Voice elsewhere on the page stops this dictation. The creator finishes those words; the chat never sends them alone.
it('keeps the words of a dictation that something else stopped, and sends nothing', async () => {
  prepareReply(async (body) => fixtureReply(body));
  render(renderChat(<GameConversation {...owner} />));
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  fireEvent.click(composer.shadowRoot!.querySelector('[part="mic"]')!);
  await waitFor(() => expect(fake.listeners.has('transcript')).toBe(true));
  act(() => fake.listeners.get('transcript')?.({ kind: 'partial', text: 'Add a door' }));
  await act(async () => fake.listeners.get('error')?.({ code: 'dictation_interrupted', message: 'Stopped' }));
  expect(await screen.findByText(/^Dictation stopped. Review the draft./)).toBeVisible();
  expect(composer).not.toHaveAttribute('data-recording');
  expect(composer.value).toBe('Add a door');
  expect(fake.api).not.toHaveBeenCalledWith(
    expect.stringContaining(messagePath),
    expect.objectContaining({ method: 'POST' }),
  );
});

it('keeps listening until work passes preflight and speaks the actual refusal when startup fails', async () => {
  prepareReply(async (body) => ({
    ...fixtureReply(body),
    reply: 'On it, adding a door.',
    proposal: { kind: 'feature', complexity: 2, plan: buildChatJob().plan },
    jobId: 'j_1',
  }));
  render(renderChat(<GameConversation {...owner} />));
  const live = await startCall();
  utter('Add a door');
  await waitFor(() => expect(client.getQueryData(chatWorkQueryKey('j_1'))).toBeTruthy());
  expect(fake.speech).not.toHaveBeenCalled();
  await act(async () => {
    client.setQueryData(chatWorkQueryKey('j_1'), {
      ...buildChatJob(),
      id: 'j_1',
      state: 'failed',
      failureReasons: ['preflight_studio_not_ready'],
    });
  });
  const refusal = "I couldn't start that change because the studio couldn't get a worker ready. Try again later.";
  await waitFor(() => expect(live.querySelector('[data-speaker="assistant"]')).toHaveTextContent(refusal));
  expect(fake.speech).toHaveBeenCalledWith(refusal, expect.anything());
});

it('says a reached limit in the call, and keeps the spoken words in the chat to send again (#3791)', async () => {
  prepareReply(() => Promise.reject(new ApiError(429, { error: 'rate_limited', details: { resetsAt: at } })));
  render(renderChat(<GameConversation {...owner} />));
  const live = await startCall();
  utter('Add a door');
  const limit = `Message limit reached. You can write again ${agentsStartText(at)}.`;
  await waitFor(() => expect(live.querySelector('[data-speaker="assistant"]')).toHaveTextContent(limit));
  expect(fake.speech).toHaveBeenCalledExactlyOnceWith(limit, expect.anything());
  fireEvent.click(within(live).getByRole('button', { name: 'End' }));
  expect(screen.getByText('Add a door')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry message' })).toBeVisible();
  // The box says nothing about a message that "may have arrived".
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

it('ends a hidden call and never speaks its late saved response when another view is open', async () => {
  let resolve!: (turn: GameConversationTurn) => void;
  let turn!: GameConversationTurn;
  prepareReply((body) => {
    turn = fixtureReply(body);
    return new Promise((done) => (resolve = done));
  });
  const { rerender } = render(renderChat(<GameConversation {...owner} />));
  await startCall();
  utter('Can you hear me?');
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  rerender(renderChat(<GameConversation {...owner} composerVisible={false} active={false} />));
  expect(screen.queryByRole('dialog', { name: 'Live voice' })).not.toBeInTheDocument();
  await act(async () => resolve(turn));
  expect(fake.speech).not.toHaveBeenCalled();
});

it('talks live in a finished task, in that task’s own thread', async () => {
  const taskPath = `${messagePath}?branch=main&job=j_task`;
  prepareReply(async (body) => fixtureReply(body), taskPath);
  render(renderChat(<GameConversation {...owner} taskJobId="j_task" />));
  const live = await startCall();
  expect(fake.voiceOptions?.target).toMatchObject({ kind: 'game_conversation', branch_id: 'main' });
  utter('Can you hear me?');
  await waitFor(() =>
    expect(live.querySelector('[data-speaker="assistant"]')).toHaveTextContent('Yes, I can hear you.'),
  );
  expect(fake.speech).toHaveBeenCalledExactlyOnceWith('Yes, I can hear you.', expect.anything());
  expect(fake.api.mock.calls.filter(([, init]) => init?.method === 'POST').map(([path]) => path)).toEqual(
    expect.arrayContaining([taskPath]),
  );
});

it('keeps a call through a failed history read, and ends it once access is lost', async () => {
  prepareReply(async (body) => fixtureReply(body));
  const answer = fake.api.getMockImplementation()!;
  let historyFailure: ApiError | undefined;
  fake.api.mockImplementation(async (path, init) => {
    if (historyFailure && path.startsWith(`${messagePath}?branch=main&after=`)) throw historyFailure;
    return answer(path, init);
  });
  render(renderChat(<GameConversation {...owner} />));
  const live = await startCall();
  // The API restarts on every deploy, and a phone changes networks: the call must outlive one failed poll.
  historyFailure = new ApiError(502, 'bad gateway');
  await act(async () => void window.dispatchEvent(new Event('online')));
  expect(await screen.findByText('Conversation history could not load.')).toBeInTheDocument();
  expect(live).toBeInTheDocument();
  utter('Can you hear me?');
  await waitFor(() => expect(fake.speech).toHaveBeenCalledWith('Yes, I can hear you.', expect.anything()));

  historyFailure = new ApiError(403, { error: 'forbidden' });
  await act(async () => void window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(live).not.toBeInTheDocument());
});

/** The chat "Ask for a change" opens in the dock, in a router that can put a review over it. */
function renderDockChat() {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  prepareReply(async (body) => fixtureReply(body));
  useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Forest' });
  const router = createMemoryRouter([{ path: '*', element: <BuildChatDock /> }], { initialEntries: ['/forest'] });
  render(renderChat(<RouterProvider router={router} />));
  return router;
}

// review-screen.css hides the dock. A call left running there would listen with nothing on screen to show or end it.
it.each(['/forest/review/3', '/game/g_1/review/c_1'])(
  'ends a call in the dock when %s covers it, and keeps the chat for afterwards',
  async (review) => {
    const router = renderDockChat();
    await startCall();
    const composer = document.querySelector('aiur-composer');
    expect(composer).toHaveAttribute('data-live-call');

    await act(() => router.navigate(review));
    expect(composer).not.toHaveAttribute('data-live-call');
    expect(composer).toBeInTheDocument();
  },
);

it('does not start a call that was still waiting for its first words when a review covered the chat', async () => {
  const router = renderDockChat();
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  const part = (name: string) => composer.shadowRoot!.querySelector<HTMLButtonElement>(`[part="${name}"]`)!;
  fireEvent.click(part('mic'));
  await waitFor(() => expect(part('voice')).toHaveAttribute('aria-label', 'Talk live'));
  act(() => fake.listeners.get('transcript')?.({ kind: 'partial', text: 'Add a door' }));
  fireEvent.click(part('voice'));

  await act(() => router.navigate('/forest/review/3'));
  await waitFor(() => expect(composer).not.toHaveAttribute('data-recording'));
  expect(screen.queryByRole('dialog', { name: 'Live voice' })).not.toBeInTheDocument();
  expect(composer.value).toBe('Add a door');
});
