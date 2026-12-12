import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgreedScope, ScopeChoices } from '@ogm/contracts';

import { ApiError } from '../../lib/api/client';
import { CREATE_RETRY_DELAYS_MS, useScopeSession } from './useScopeSession';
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

describe('useScopeSession', () => {
  it('orders a streamed text choice after the creator message regardless of their IDs', async () => {
    const transport = fakeTransport();
    const command = {
      decision_id: 'd_1',
      question: 'Real-time or turn-based?',
      options: [{ id: 'turn-based', label: 'Turn-based' }],
      status: 'open' as const,
    };
    vi.mocked(transport.subscribe).mockImplementation((jobId, onMessage) => {
      onMessage(
        {
          id: '01KDH5FHD0PM0RNYKANCADCVG8',
          job_id: jobId,
          at: '2026-11-02T06:59:00.000Z',
          actor: 'agent',
          kind: 'command',
          command,
        },
        true,
      );
      onMessage(
        {
          id: 'm_e857cf48-30d5-4f6b-9eff-c1da832dbb03',
          job_id: jobId,
          at: '2026-11-02T06:58:00.000Z',
          actor: 'creator',
          kind: 'text',
          text: 'Let us fight goblins after dark.',
        },
        true,
      );
      return vi.fn();
    });

    const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await waitFor(() =>
      expect(result.current.turns).toEqual([
        { id: 'm_e857cf48-30d5-4f6b-9eff-c1da832dbb03', who: 'you', text: 'Let us fight goblins after dark.' },
        {
          id: '01KDH5FHD0PM0RNYKANCADCVG8',
          who: 'builder',
          text: command.question,
          quickReply: { jobId: 'j_1', command },
        },
      ]),
    );
  });

  it('keeps consecutive assistant replies with the same timestamp in stream order', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.subscribe).mockImplementation((jobId, onMessage) => {
      const reply = { job_id: jobId, at: '2026-11-02T06:59:00.000Z', actor: 'agent', kind: 'text' } as const;
      onMessage({ ...reply, id: 'm_f0000000-0000-0000-0000-000000000000', text: 'Start with one island.' }, true);
      onMessage({ ...reply, id: 'm_10000000-0000-0000-0000-000000000000', text: 'Then unlock the next one.' }, true);
      return vi.fn();
    });

    const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('agreed'));
    expect(result.current.turns.map(({ text }) => text)).toEqual([
      'Start with one island.',
      'Then unlock the next one.',
    ]);
  });

  it('keeps a same-timestamp reply in place when the stream updates it', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.subscribe).mockImplementation((jobId, onMessage) => {
      const reply = { job_id: jobId, at: '2026-11-02T06:59:00.000Z', actor: 'agent', kind: 'text' } as const;
      const first = { ...reply, id: 'm_f0000000-0000-0000-0000-000000000000', text: 'Start with one island.' };
      onMessage(first, true);
      onMessage({ ...reply, id: 'm_10000000-0000-0000-0000-000000000000', text: 'Then unlock the next one.' }, true);
      onMessage({ ...first, text: 'Start with a small island.' }, true);
      return vi.fn();
    });

    const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('agreed'));
    expect(result.current.turns.map(({ text }) => text)).toEqual([
      'Start with a small island.',
      'Then unlock the next one.',
    ]);
  });

  it('keeps native media decisions out of the text quick replies', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.subscribe).mockImplementation((jobId, onMessage) => {
      onMessage(
        {
          id: 'm_media',
          job_id: jobId,
          at: '2026-11-02T06:59:00.000Z',
          actor: 'agent',
          kind: 'command',
          command: {
            decision_id: 'd_media',
            question: 'Which cover looks right?',
            options: [
              { id: 'ink', label: 'Ink' },
              { id: 'paper', label: 'Paper' },
            ],
            choice_kind: 'media',
            status: 'open',
          },
        },
        true,
      );
      return vi.fn();
    });

    const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('agreed'));
    expect(result.current.turns).toEqual([]);
  });

  it('offers reauthentication when a scope session needs fresh proof', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.createSession).mockRejectedValue(new ApiError(401, { error: 'fresh_sign_in_required' }));
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('reauthenticate'));
  });
  it('explains a weekly Energy refusal and its reset', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.createSession).mockRejectedValue(
      new ApiError(402, { error: 'energy_limit_reached', window: 'week', resetsAt: '2026-11-30T08:00:00.000Z' }),
    );
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('unavailable'));
    expect(result.current.error).toContain('The limit resets');
    expect(result.current.error).not.toContain('builder is unavailable');
  });

  it('does not overlap session polls', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    let resolveFirst!: (value: Awaited<ReturnType<ScopeTransport['getSession']>>) => void;
    const firstPoll = new Promise<Awaited<ReturnType<ScopeTransport['getSession']>>>((resolve) => {
      resolveFirst = resolve;
    });
    vi.mocked(transport.getSession)
      .mockReturnValueOnce(firstPoll)
      .mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'agreed', scope });
    const { unmount } = renderHook(() => useScopeSession('g_1', choices, transport));

    await act(async () => Promise.resolve());
    expect(transport.getSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(4_000);
      await Promise.resolve();
    });
    expect(transport.getSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ sessionId: 's_1', chatJobId: 'j_1', status: 'agreed', scope });
      await firstPoll;
    });
    await act(async () => {
      vi.advanceTimersByTime(2_000);
      await Promise.resolve();
    });

    expect(transport.getSession).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('streams builder replies and exposes the agreed plan', async () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));

    await waitFor(() => expect(result.current.status).toBe('agreed'));
    expect(result.current.sessionId).toBe('s_1');
    expect(result.current.jobId).toBe('j_1');
    expect(result.current.scope).toEqual(scope);
    expect(result.current.turns).toContainEqual({
      id: 'm_1',
      who: 'builder',
      text: 'Three islands is a good first version.',
    });
  });

  it('posts creator text through the scope job chat', async () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.jobId).toBe('j_1'));

    await act(async () => result.current.send('keep it small'));

    expect(transport.postText).toHaveBeenCalledWith('j_1', 'keep it small');
    expect(result.current.turns).toContainEqual({ id: 'm_2', who: 'you', text: 'keep it small' });
  });

  // The creation flow's scope chat sends attachments through the same job chat post as the build chat (#222).
  it('posts attachment ids with the creator message', async () => {
    const transport = fakeTransport();
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.jobId).toBe('j_1'));

    await act(async () => result.current.send('use my sketch', ['a_1', 'a_2']));

    expect(transport.postText).toHaveBeenCalledWith('j_1', 'use my sketch', ['a_1', 'a_2']);
  });

  it('abandons the temporary scope session when the creator leaves before Finish', async () => {
    const transport = fakeTransport();
    const { result, unmount } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await waitFor(() => expect(result.current.sessionId).toBe('s_1'));

    unmount();

    expect(transport.abandonSession).toHaveBeenCalledWith('new-draft', 's_1');
  });

  it('abandons a draft if the creator leaves while it is still being created', async () => {
    const transport = fakeTransport();
    let resolveCreate!: (value: { sessionId: string; jobId: string }) => void;
    const creation = new Promise<{ sessionId: string; jobId: string }>((resolve) => {
      resolveCreate = resolve;
    });
    vi.mocked(transport.createSession).mockReturnValue(creation);
    const { unmount } = renderHook(() => useScopeSession('new-draft', choices, transport));

    unmount();
    await act(async () => {
      resolveCreate({ sessionId: 's_1', jobId: 'j_1' });
      await creation;
      await Promise.resolve();
    });

    expect(transport.abandonSession).toHaveBeenCalledWith('new-draft', 's_1');
  });

  // Kevin's phone, 2026-12-09: the shared daemon stalled, the create answered 503 or the /api proxy cut it at 26 s,
  // and the talk step went straight to "The builder lost the conversation" with no way back but a reload.
  it('keeps connecting through a stalled builder and opens once a retry succeeds', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    vi.mocked(transport.createSession)
      .mockRejectedValueOnce(new ApiError(503, { error: 'draft_scope_unavailable' }))
      .mockRejectedValueOnce(new ApiError(504, null))
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValue({ sessionId: 's_1', jobId: 'j_1' });
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));

    for (const delay of CREATE_RETRY_DELAYS_MS.slice(0, 3)) {
      await act(async () => Promise.resolve());
      expect(result.current.status).toBe('connecting');
      await act(async () => {
        vi.advanceTimersByTime(delay);
        await Promise.resolve();
      });
    }
    await act(async () => Promise.resolve());

    expect(transport.createSession).toHaveBeenCalledTimes(4);
    expect(result.current.jobId).toBe('j_1');
    unmount();
  });

  it('offers another try once the retries run out', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    vi.mocked(transport.createSession).mockRejectedValue(new ApiError(503, { error: 'draft_scope_unavailable' }));
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));
    for (const delay of CREATE_RETRY_DELAYS_MS) {
      await act(async () => {
        await Promise.resolve();
        vi.advanceTimersByTime(delay);
      });
    }
    await act(async () => Promise.resolve());
    expect(result.current.status).toBe('unavailable');
    expect(transport.createSession).toHaveBeenCalledTimes(CREATE_RETRY_DELAYS_MS.length + 1);

    vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
    await act(async () => result.current.tryAgain());
    await act(async () => Promise.resolve());
    expect(result.current.jobId).toBe('j_2');
    unmount();
  });

  it('does not retry a refusal that a retry cannot fix', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.createSession).mockRejectedValue(new ApiError(403, { error: 'forbidden' }));
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(transport.createSession).toHaveBeenCalledOnce();
  });

  // Kevin typed into a New Game screen that never opened (2026-12-10: "i never even see an input"). What the creator
  // says while the builder is still connecting must reach the builder once it joins, not vanish.
  it('holds what the creator says while connecting and sends it once the draft opens', async () => {
    const transport = fakeTransport();
    let open!: (session: { sessionId: string; jobId: string }) => void;
    vi.mocked(transport.createSession).mockReturnValue(new Promise((resolve) => (open = resolve)));
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));

    await act(async () => result.current.send('a bakery on floating islands'));
    expect(transport.postText).not.toHaveBeenCalled();
    expect(result.current.turns).toContainEqual(
      expect.objectContaining({ who: 'you', text: 'a bakery on floating islands' }),
    );

    await act(async () => open({ sessionId: 's_1', jobId: 'j_1' }));
    await waitFor(() => expect(transport.postText).toHaveBeenCalledWith('j_1', 'a bakery on floating islands'));
    await waitFor(() =>
      expect(result.current.turns.filter(({ text }) => text === 'a bakery on floating islands')).toHaveLength(0),
    );
    unmount();
  });

  // A lost draft must never cost the creator their words: Try again sends them to the new draft.
  it('carries the creator’s words into the next draft when the conversation is lost', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' });
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));
    await waitFor(() => expect(result.current.jobId).toBe('j_1'));
    await act(async () => result.current.send('keep it small'));

    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'abandoned' });
    await waitFor(() => expect(result.current.status).toBe('error'), { timeout: 4_000 });
    expect(result.current.turns).toContainEqual(expect.objectContaining({ who: 'you', text: 'keep it small' }));

    vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_2', chatJobId: 'j_2', status: 'open' });
    vi.mocked(transport.postText).mockClear();
    await act(async () => result.current.tryAgain());
    await waitFor(() => expect(transport.postText).toHaveBeenCalledWith('j_2', 'keep it small'));
    unmount();
  });

  it('carries a confirmed quick reply into the next draft in conversation order', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' });
    const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
    await act(async () => Promise.resolve());
    await act(async () => result.current.send('keep it small'));

    act(() => {
      result.current.addMessage({
        id: 'm_3',
        job_id: 'j_1',
        at: '2026-11-02T07:01:00.000Z',
        actor: 'agent',
        kind: 'command',
        command: {
          decision_id: 'd_1',
          question: 'Real-time or turn-based?',
          options: [{ id: 'turn-based', label: 'Turn-based' }],
          status: 'open',
        },
      });
    });
    act(() => result.current.confirmQuickReply('j_1', 'm_3', 'turn-based'));

    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'abandoned' });
    await act(async () => vi.advanceTimersByTime(2_000));
    expect(result.current.status).toBe('error');

    vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_2', chatJobId: 'j_2', status: 'open' });
    vi.mocked(transport.postText).mockClear();
    await act(async () => result.current.tryAgain());
    expect(transport.postText).toHaveBeenNthCalledWith(1, 'j_2', 'keep it small');
    expect(transport.postText).toHaveBeenNthCalledWith(
      2,
      'j_2',
      'My answer to “Real-time or turn-based?” was “Turn-based”.',
    );
  });

  it('keeps an open conversation and its history when a poll fails for a moment', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    vi.mocked(transport.getSession)
      .mockRejectedValueOnce(new ApiError(502, null))
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' });
    const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));
    for (let poll = 0; poll < 3; poll += 1) {
      await act(async () => {
        await Promise.resolve();
        vi.advanceTimersByTime(2_000);
      });
    }
    await act(async () => Promise.resolve());

    expect(result.current.status).toBe('open');
    expect(result.current.error).toBe('');
    expect(result.current.turns).toContainEqual({
      id: 'm_1',
      who: 'builder',
      text: 'Three islands is a good first version.',
    });
    unmount();
  });

  it('reports a missing scope route without enabling admission', async () => {
    const transport = fakeTransport();
    vi.mocked(transport.getSession).mockRejectedValue(new ApiError(404, { error: 'not_found' }));
    const { result } = renderHook(() => useScopeSession('g_1', choices, transport));

    await waitFor(() => expect(result.current.status).toBe('unavailable'));
    expect(result.current.scope).toBeUndefined();
    expect(result.current.error).toContain('unavailable');
  });
});
