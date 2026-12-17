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

    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'abandoned' });
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.turns).toContainEqual(expect.objectContaining({ who: 'you', text: 'keep it small' }));

    vi.mocked(transport.createSession).mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' });
    vi.mocked(transport.getSession).mockResolvedValue({ sessionId: 's_2', chatJobId: 'j_2', status: 'open' });
    vi.mocked(transport.postText).mockClear();
    await act(async () => result.current.tryAgain());
    await waitFor(() => expect(transport.postText).toHaveBeenCalledWith('j_2', 'keep it small'));
    unmount();
  });
});
