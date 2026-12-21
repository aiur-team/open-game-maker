import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgreedScope, ScopeChoices } from '@ogm/contracts';

import { useScopeSession } from './useScopeSession';
import type { ScopeTransport } from './transport';

const choices: ScopeChoices = {
  genre: 'Adventure',
  vibe: 'Cozy',
  family: 'smallscaleint',
  world: 'Sky islands',
  players: 'single',
  pov: 'iso',
};

const scope: AgreedScope = {
  session_id: 's_1',
  revision: 1,
  title: 'Midnight Crumbs',
  summary: 'Deliver bread between floating islands.',
  scope: { included: ['three islands'], excluded: [] },
  tickets: [
    {
      key: 'game',
      title: 'Build the game',
      skills: [],
      dependsOn: [],
      acceptanceCriteria: ['A delivery is playable.'],
    },
  ],
  complexity: 2,
  open_questions: [],
  ideas: [],
};

afterEach(() => vi.useRealTimers());

function fakeTransport(): ScopeTransport {
  return {
    createSession: vi.fn().mockResolvedValue({ sessionId: 's_1', jobId: 'j_1' }),
    getSession: vi.fn().mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'agreed', scope }),
    abandonSession: vi.fn().mockResolvedValue(undefined),
    postText: vi.fn().mockResolvedValue({
      id: 'm_2',
      job_id: 'j_1',
      at: '2026-11-02T07:00:00.000Z',
      actor: 'creator',
      kind: 'text',
      text: 'keep it small',
    }),
    subscribe: vi.fn((_jobId, onMessage) => {
      onMessage({
        id: 'm_1',
        job_id: 'j_1',
        at: '2026-11-02T06:59:00.000Z',
        actor: 'agent',
        kind: 'text',
        text: 'Three islands is a good first version.',
      });
      return () => undefined;
    }),
  };
}

describe('useScopeSession rereads', () => {
  it('reads the session again when a reply arrives, without waiting for the next poll', async () => {
    const transport = fakeTransport();
    let reply: Parameters<ScopeTransport['subscribe']>[1] | undefined;
    vi.mocked(transport.subscribe).mockImplementation((_jobId, onMessage) => {
      reply = onMessage;
      return () => undefined;
    });
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' });
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('open'));

    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'agreed', scope });
    act(() =>
      reply!(
        { id: 'm_9', job_id: 'j_1', at: '2026-11-02T07:00:00.000Z', actor: 'agent', kind: 'text', text: 'Done.' },
        true,
      ),
    );
    await waitFor(() => expect(result.current.status).toBe('agreed'));
    unmount();
  });

  // A lost draft must never cost the creator their words: Try again sends them to the new draft.
  it('carries the creator’s words into the next draft when the conversation is lost', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const transport = fakeTransport();
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' });
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.jobId).toBe('j_1'));
    await act(async () => result.current.send('keep it small'));
    act(() => result.current.retain());

    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'abandoned' });
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.turns).toContainEqual(expect.objectContaining({ who: 'you', text: 'keep it small' }));

    vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_2', chatJobId: 'j_2', status: 'open' });
    vi.mocked(transport.postText).mockClear();
    await act(async () => result.current.tryAgain());
    await waitFor(() => expect(transport.postText).toHaveBeenCalledWith('j_2', 'keep it small'));
    expect(transport.abandonSession).toHaveBeenCalledWith('g_1', 's_1');
    unmount();
    expect(transport.abandonSession).toHaveBeenCalledWith('g_1', 's_2');
  });
});

it('keeps thinking through an overtaken reply and clears plan readiness when the next answer needs details', async () => {
  const transport = fakeTransport();
  let receive!: Parameters<ScopeTransport['subscribe']>[1];
  vi.mocked(transport.subscribe).mockImplementation((_jobId, onMessage) => {
    receive = onMessage;
    return () => undefined;
  });
  const session = { sessionId: 's_1', chatJobId: 'j_1', status: 'agreed' as const, scope };
  vi.mocked(transport.getSession).mockResolvedValue({ ...session, thinking: true });
  const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
  await waitFor(() => expect(result.current.scope).toEqual(scope));
  expect(result.current.thinking).toBe(true);
  const earlierReply = {
    id: 'm_3',
    job_id: 'j_1',
    at: '2026-11-02T07:01:00.000Z',
    actor: 'agent',
    kind: 'text',
    text: 'Earlier reply.',
  } as const;
  await act(async () => receive(earlierReply, true));
  expect(result.current.thinking).toBe(true);

  vi.mocked(transport.getSession).mockResolvedValue({
    sessionId: 's_1',
    chatJobId: 'j_1',
    status: 'open',
    thinking: false,
  });
  act(() => receive({ ...earlierReply, id: 'm_4', text: 'What should the player race?' }, true));
  await waitFor(() => expect(result.current.thinking).toBe(false));
  expect(result.current.scope).toBeUndefined();
});

it('does not briefly make an old plan ready while refreshing after an assistant reply', async () => {
  const transport = fakeTransport();
  let receive!: Parameters<ScopeTransport['subscribe']>[1];
  vi.mocked(transport.subscribe).mockImplementation((_jobId, onMessage) => {
    receive = onMessage;
    return () => undefined;
  });
  const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
  await waitFor(() => expect(result.current.status).toBe('agreed'));
  await act(async () => result.current.send('Actually change the goal.'));
  expect(result.current.thinking).toBe(true);

  let release!: (session: Awaited<ReturnType<ScopeTransport['getSession']>>) => void;
  vi.mocked(transport.getSession).mockReturnValue(new Promise((resolve) => (release = resolve)));
  act(() =>
    receive(
      {
        id: 'm_3',
        job_id: 'j_1',
        at: '2026-11-02T07:01:00.000Z',
        actor: 'agent',
        kind: 'text',
        text: 'What should players collect?',
      },
      true,
    ),
  );
  expect(result.current.thinking).toBe(true);
  await act(async () => release({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' }));
  expect(result.current.thinking).toBe(false);
  expect(result.current.scope).toBeUndefined();
});

it('returns the stored message to the shared composer so a clock-skewed optimistic echo can be removed', async () => {
  const transport = fakeTransport();
  const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
  await waitFor(() => expect(result.current.status).toBe('agreed'));
  act(() =>
    result.current.addMessage({
      id: 'optimistic',
      job_id: 'j_1',
      at: '2026-11-02T07:01:00.000Z',
      actor: 'creator',
      kind: 'text',
      text: 'keep it small',
      optimistic: true,
    }),
  );
  await act(async () => {
    // AiurComposer removes its exact optimistic ID only when postText returns a stored message.
    const posted = await result.current.send('keep it small');
    expect(posted).toMatchObject({ id: 'm_2' });
    if (posted?.id) result.current.removeMessage('optimistic');
  });
  expect(result.current.turns.filter(({ text }) => text === 'keep it small')).toHaveLength(1);
});

it('shows a retry when a queued message fails to send and preserves it for the new draft', async () => {
  const transport = fakeTransport();
  let open!: (session: Awaited<ReturnType<ScopeTransport['createSession']>>) => void;
  vi.mocked(transport.createSession).mockReturnValueOnce(new Promise((resolve) => (open = resolve)));
  vi.mocked(transport.postText).mockRejectedValueOnce(new TypeError('network unavailable'));
  const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
  await act(async () => result.current.send('keep it small'));
  await act(async () => open({ sessionId: 's_1', jobId: 'j_1' }));
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.thinking).toBe(false);
  expect(result.current.error).toContain('Try again');
  expect(result.current.turns).toContainEqual(expect.objectContaining({ who: 'you', text: 'keep it small' }));
  await act(async () => result.current.send('add a dragon'));
  expect(result.current.turns.filter(({ text }) => text === 'add a dragon')).toHaveLength(1);
  expect(transport.postText).toHaveBeenCalledTimes(1);

  vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
  await act(async () => result.current.tryAgain());
  await waitFor(() => expect(transport.postText).toHaveBeenCalledTimes(3));
  expect(transport.postText).toHaveBeenNthCalledWith(2, 'j_2', 'keep it small');
  expect(transport.postText).toHaveBeenNthCalledWith(3, 'j_2', 'add a dragon');
  expect(result.current.status).not.toBe('error');
});

it('refreshes the attached draft after Finish fails and keeps the plan ready for retry', async () => {
  const transport = fakeTransport();
  const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
  await waitFor(() => expect(result.current.status).toBe('agreed'));
  act(() => result.current.retain());
  expect(result.current.frozen).toBe(false);
  vi.mocked(transport.getSession).mockResolvedValue({
    sessionId: 's_1',
    chatJobId: 'j_1',
    status: 'agreed',
    scope,
    attached: true,
  });
  await act(async () => result.current.refresh());
  expect(result.current.frozen).toBe(true);
  expect(result.current.thinking).toBe(false);
  expect(result.current.scope).toEqual(scope);
  await expect(result.current.send('One more thing')).rejects.toThrow('plan has been saved');
  expect(transport.postText).not.toHaveBeenCalled();
});
