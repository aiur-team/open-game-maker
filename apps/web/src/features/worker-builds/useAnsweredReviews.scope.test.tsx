import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { rememberScopedAnswer, useAnsweredReviews, type AnsweredScope } from './useAnsweredReviews';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api }));
afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
});
it('persists embedded answers per account while showing only the current scope', () => {
  sessionStorage.setItem(
    'ogm:answered-review-commands',
    JSON.stringify([{ command: { decision_id: 'private', game_id: 'other' } }]),
  );
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const all: AnsweredScope = { scope: 'all', games: ['g1'], creatorId: 'u1', sessionId: 's1', includeLedger: true };
  const first = renderHook(() => useAnsweredReviews([], [], all), { wrapper });
  const history = renderHook(() => useAnsweredReviews([], [], all), { wrapper });
  const otherSession = renderHook(() => useAnsweredReviews([], [], { ...all, sessionId: 's2' }), { wrapper });
  expect(first.result.current.sessionAnsweredCommands).toEqual([]);
  const core = {
    source: 'core' as const,
    job_id: null,
    ticket: '9',
    title: 'Core',
    command_id: 'c',
    decision_id: 'd',
    version: 1,
    question: 'Core?',
    blocking: true,
    opened_at: '',
    options: [],
  };
  const game = {
    ...core,
    source: undefined,
    game_id: 'g1',
    game_title: 'Game',
    job_id: 'j',
    ticket: '1',
    decision_id: 'g',
  };
  const gameCommand = {
    game_id: game.game_id,
    game_title: game.game_title,
    job_id: game.job_id,
    ticket: game.ticket,
    title: game.title,
    command_id: game.command_id,
    decision_id: game.decision_id,
    version: game.version,
    question: game.question,
    blocking: game.blocking,
    opened_at: game.opened_at,
    options: game.options,
  };
  act(() => {
    first.result.current.rememberCommand(core);
    first.result.current.rememberCommand(gameCommand);
  });
  expect(history.result.current.sessionAnsweredCommands.map(({ command }) => command.decision_id)).toEqual(['d', 'g']);
  expect(otherSession.result.current.sessionAnsweredCommands).toEqual([]);
  act(() => rememberScopedAnswer('u1', 's1', core, { likes: ['a'], dislikes: [], choice: 'Picked A' }));
  expect(
    history.result.current.sessionAnsweredCommands.find(({ command }) => command.decision_id === 'd')?.review,
  ).toMatchObject({
    choice: 'Picked A',
  });
  // A later update in the writer still reads the current scoped answer set.
  act(() => first.result.current.rememberCommand(gameCommand));
  expect(history.result.current.sessionAnsweredCommands).toHaveLength(2);
  history.unmount();
  otherSession.unmount();
  first.unmount();
  const reopened = renderHook(() => useAnsweredReviews([], [], all), { wrapper });
  expect(reopened.result.current.sessionAnsweredCommands.map(({ command }) => command.decision_id)).toEqual(['d', 'g']);
  reopened.unmount();
  const chat = renderHook(
    () => useAnsweredReviews([], [], { ...all, scope: 'chat', context: { gameId: 'g1', ticket: '1', jobId: 'j' } }),
    { wrapper },
  );
  expect(chat.result.current.sessionAnsweredCommands.map(({ command }) => command.decision_id)).toEqual(['g']);
  chat.unmount();
  const otherAccount = renderHook(() => useAnsweredReviews([], [], { ...all, creatorId: 'u2' }), { wrapper });
  expect(otherAccount.result.current.sessionAnsweredCommands).toEqual([]);
  otherAccount.unmount();
  client.clear();
});
