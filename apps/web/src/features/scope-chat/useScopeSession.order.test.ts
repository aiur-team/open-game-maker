import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { ScopeChoices } from '@ogm/contracts';

import type { ScopeTransport } from './transport';
import { useScopeSession } from './useScopeSession';

const choices = {} as ScopeChoices;

function fakeTransport(): ScopeTransport {
  return {
    createSession: vi.fn(async () => ({ sessionId: 's_1', jobId: 'j_1' })),
    getSession: vi.fn(async () => ({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' as const })),
    abandonSession: vi.fn(async () => undefined),
    postText: vi.fn(),
    subscribe: vi.fn(),
  };
}

it('keeps a message still waiting for the server at the end, whatever its clock says', async () => {
  const row = { job_id: 'j_1', kind: 'text' } as const;
  const transport = fakeTransport();
  vi.mocked(transport.subscribe).mockImplementation((_jobId, onMessage) => {
    const at = '2026-11-02T06:59:00.000Z';
    onMessage({ ...row, id: 'greeting', actor: 'agent', at, text: 'Hello.', sequence: 1 }, true);
    return vi.fn();
  });
  const { result } = renderHook(() => useScopeSession('new-draft', choices, transport));
  await waitFor(() => expect(result.current.turns).toHaveLength(1));
  act(() =>
    result.current.addMessage({
      ...row,
      id: 'optimistic-1',
      actor: 'creator',
      at: '2026-11-02T06:00:00.000Z',
      text: 'A slow clock.',
      optimistic: true,
    }),
  );
  expect(result.current.turns.map(({ text }) => text)).toEqual(['Hello.', 'A slow clock.']);
});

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
        sequence: 2,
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
        sequence: 1,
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
