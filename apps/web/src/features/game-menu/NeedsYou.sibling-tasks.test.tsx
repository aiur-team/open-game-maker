import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TaskItem } from '@ogm/contracts/browser';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { useTaskReviewHistory } from '../worker-builds/useTaskReviewHistory';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { NeedsYou } from './NeedsYou';
import { reviewCards } from './model';
import { taskCardMatches, taskFeedRows } from './taskFeedRows';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../worker-builds/TicketConversation', () => ({
  TicketConversation: ({ onClose }: { onClose(): void }) => <button onClick={onClose}>Close conversation</button>,
}));
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const game = 'g_00000000-0000-4000-8000-000000000002';
const ids = ['dec_0000000000000001', 'dec_0000000000000002'];
const item = (id: string) =>
  TaskItem.parse({
    identity: { source: 'game', daemon: 'game', repo: 'org/game', ticket: '42', command_id: id, game_id: game },
    game_title: 'Game',
    command: {
      job_id: null,
      ticket: '42',
      title: 'Review',
      command_id: id,
      decision_id: id,
      review_round_id: 'round-1',
      version: 1,
      question: 'How is it?',
      blocking: false,
      opened_at: '2026-12-16T00:00:00Z',
      options: [
        { id: 'approved', label: 'Looks right' },
        { id: 'needs_work', label: 'Needs work' },
      ],
    },
  });
const round = {
  id: 'round-1',
  ticket: '42',
  round: 2,
  question: 'How is it?',
  media: [{ kind: 'still' as const, url: '/fixture.png' }],
};

function showTasks(tasks = ids.map(item)) {
  const rows = taskFeedRows(tasks, [{ kind: 'round', gameId: game, round }]);
  render(
    <QueryClientProvider client={queryClient}>
      <NeedsYou
        workers={[]}
        reviews={rows.reviews}
        commands={rows.commands}
        decisions={rows.decisions}
        targets={[]}
        directCommands={rows.decisions}
        sessions={[]}
        creatorId="creator"
        gameTitles={new Map([[game, 'Game']])}
        readOnlyReviewGames={[]}
        error={false}
        incomplete={false}
        onQuestions={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
}

function HistoryTasks({ tasks, available }: { tasks: TaskItem[]; available: WorkerReview[] }) {
  const history = useTaskReviewHistory(tasks, available, 'creator');
  const rows = taskFeedRows(tasks, [...available, ...history.reviews]);
  return (
    <NeedsYou
      workers={[]}
      reviews={rows.reviews}
      commands={rows.commands}
      decisions={rows.decisions}
      targets={[]}
      directCommands={rows.decisions}
      sessions={[]}
      creatorId="creator"
      gameTitles={new Map([[game, 'Game']])}
      readOnlyReviewGames={[]}
      error={history.error}
      incomplete={history.loading}
      onQuestions={() => {}}
    />
  );
}

it('keeps sibling reviews independently selectable and answers their own Commands', async () => {
  api.mockResolvedValue({ status: 'answered', reviews: [] });
  showTasks();
  const siblings = screen.getAllByRole('button', { name: /^How is it\?/ });
  expect(siblings[0]).toHaveTextContent('Round 2');
  expect(siblings[0]).toHaveAccessibleName(/task 42/);
  for (const row of siblings) {
    expect(row).not.toHaveTextContent(/dec_000000000000000/);
    expect(row).not.toHaveAccessibleName(/dec_000000000000000/);
  }
  fireEvent.click(siblings[1]!);
  expect(screen.getByRole('img', { name: 'Option A' })).toHaveAttribute('src', '/fixture.png');
  expect(screen.getAllByRole('article', { name: 'How is it?' })).toHaveLength(1);
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(api).toHaveBeenCalledWith(
    `/games/${game}/commands/${ids[1]}/answer`,
    expect.objectContaining({ json: expect.objectContaining({ option_id: 'approved', version: 1 }) }),
  );
  expect(screen.queryByRole('article', { name: 'How is it?' })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: /^How is it\?/ })[0]!);
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(api).toHaveBeenCalledWith(
    `/games/${game}/commands/${ids[0]}/answer`,
    expect.objectContaining({ json: expect.objectContaining({ option_id: 'approved', version: 1 }) }),
  );
});

/* A request's number in its game only names its link: "Round 21" would tell the creator of twenty rounds they never saw. */
it('names the round a request was asked in, never its number in the game', () => {
  api.mockResolvedValue({ reviews: [] });
  const options = ['Day', 'Night'].map((label) => {
    const id = label.toLowerCase();
    return { id, label, media: { url: `https://example.test/${id}.png`, width: 9, height: 9 } };
  });
  const asked = (id: string, question: string, roundId?: string) => {
    const task = item(id);
    return TaskItem.parse({
      ...task,
      command: { ...task.command, question, options, review_number: 21, review_round_id: roundId },
    });
  };
  showTasks([asked(ids[0]!, 'Which sky?', 'round-1'), asked(ids[1]!, 'Which sea?')]);
  const sky = screen.getByRole('button', { name: /^Which sky\?/ });
  expect(within(sky).getByText('Round 2')).toBeVisible();
  expect(within(screen.getByRole('button', { name: /^Which sea\?/ })).getByText('Needs you')).toBeVisible();
  fireEvent.click(sky);
  expect(within(screen.getByRole('article', { name: 'Which sky?' })).getByText('Round 2')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /^Which sea\?/ }));
  expect(within(screen.getByRole('article', { name: 'Which sea?' })).getByText('Needs you')).toBeVisible();
});

it('dismisses one sibling Command without dismissing its round or sibling', async () => {
  api.mockImplementation(async (path: string) =>
    path.endsWith('/dismiss') ? { id: 'dismissal', remainingMs: 10000 } : { reviews: [] },
  );
  showTasks();
  const row = screen.getAllByRole('button', { name: /^How is it\?/ })[0]!.closest('.task-card');
  expect(row).not.toBeNull();
  fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /Dismiss:/ }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      `/games/${game}/commands/${ids[0]}/dismiss`,
      expect.objectContaining({ method: 'POST', json: { version: 1 } }),
    ),
  );
  expect(screen.getAllByRole('button', { name: /^How is it\?/ })).toHaveLength(1);
});

it('keeps a remaining sibling actionable after the round is answered and Tasks refresh', async () => {
  api.mockImplementation(async (path: string) =>
    path.includes('/review-rounds?')
      ? { rounds: [{ ...round, verdict: 'approved' }] }
      : { status: 'answered', reviews: [] },
  );
  const initial = [item(ids[0]!), item(ids[1]!)];
  const renderTasks = (tasks: TaskItem[], available: WorkerReview[]) => (
    <QueryClientProvider client={queryClient}>
      <HistoryTasks tasks={tasks} available={available} />
    </QueryClientProvider>
  );
  const view = render(renderTasks(initial, [{ kind: 'round', gameId: game, round }]));
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
  fireEvent.click(screen.getAllByRole('button', { name: /^How is it\?/ })[0]!);
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.queryByRole('article', { name: 'How is it?' })).toBeNull();
  vi.useRealTimers();
  view.rerender(renderTasks([initial[1]!], []));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(`/games/${game}/review-rounds?includeGameplay=1&historyTicket=42`, {
      signal: expect.any(AbortSignal),
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^How is it\?/ }).querySelector('img')).toHaveAttribute(
      'src',
      '/fixture.png',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: /^How is it\?/ }));
  expect(screen.getByRole('img', { name: 'Option A' })).toHaveAttribute('src', '/fixture.png');
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(api).toHaveBeenCalledWith(
    `/games/${game}/commands/${ids[1]}/answer`,
    expect.objectContaining({ json: expect.objectContaining({ option_id: 'approved', version: 1 }) }),
  );
});

it('preserves round deep links while giving each sibling a distinct card key', () => {
  const rows = taskFeedRows(ids.map(item), [{ kind: 'round', gameId: game, round }]);
  const cards = reviewCards(rows.reviews, rows.commands, []);
  expect(new Set(cards.map((card) => card.key)).size).toBe(2);
  expect(cards.every((card) => taskCardMatches(card, 'round-1'))).toBe(true);
  expect(cards.every((card) => taskCardMatches(card, `${game}:round:round-1`))).toBe(true);
  expect(cards.map((card) => taskCardMatches(card, ids[0]!))).toEqual([true, false]);
});
