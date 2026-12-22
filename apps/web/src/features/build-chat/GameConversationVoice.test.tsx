import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { VoiceClientOptions } from '@ogm/voice-client';
import type { ReactElement } from 'react';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { agentsStartText } from '../energy/LimitReached';
import { GameConversation } from './GameConversation';
import { chatWorkQueryKey } from './chat-work';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';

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
afterEach(() => client.clear());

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

function prepareReply(reply: (body: { requestId: string; message: string }) => Promise<GameConversationTurn>) {
  fake.api.mockImplementation(async (path, init) => {
    if (path === '/voice/token') return { token: 'token', url: 'wss://example.test/ws/voice', expires_at: at };
    if (path === `${messagePath}?branch=main` && init?.method === 'POST')
      return reply(init.json as { requestId: string; message: string });
    if (path.startsWith(`${messagePath}?branch=main&after=`)) return { messages: [], nextAfter: 0 };
    if (path === '/jobs/j_1') return { ...buildChatJob(), id: 'j_1', state: 'admitted' };
    throw new Error(`Unexpected request ${path}`);
  });
}

async function startCall() {
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  const part = (name: string) => composer.shadowRoot!.querySelector<HTMLButtonElement>(`[part="${name}"]`)!;
  fireEvent.click(part('mic'));
  await waitFor(() => expect(part('voice')).toHaveAttribute('aria-label', 'Talk live'));
  expect(part('voice').hidden).toBe(false);
  fireEvent.click(part('voice'));
  act(() => fake.listeners.get('transcript')?.({ kind: 'final', text: '' }));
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

it('preserves dictation without starting a game live call in a finished-task conversation', async () => {
  fake.api.mockImplementation(async (path) => {
    if (path.startsWith(`${messagePath}?branch=main&job=j_task&after=`))
      return { messages: [fixtureReply({ requestId: 'saved-task-turn', message: 'Task follow-up' })], nextAfter: 1 };
    throw new Error(`Unexpected request ${path}`);
  });
  render(renderChat(<GameConversation {...owner} taskJobId="j_task" />));
  expect(await screen.findByText('Task follow-up')).toBeVisible();
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  expect(composer.adapters.dictation).toBeDefined();
  expect(composer.adapters.voice).toBeUndefined();
  expect(fake.api.mock.calls.some(([path]) => path === '/voice/token')).toBe(false);
});
