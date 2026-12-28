import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts';
import { queryClient } from '../../app/query';
import { ReviewCommandCard } from './ReviewCommandCard';
import { command as fixture } from './command-review-fixture';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

afterEach(() => {
  cleanup();
  queryClient.clear();
  api.mockReset();
});

it('does not mark a newer version answered when an older request completes late', async () => {
  let finish!: (value: object) => void;
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const command: CreatorCommand = {
    game_id: 'g',
    game_title: 'Game',
    job_id: null,
    ticket: null,
    title: 'Choose',
    command_id: 'c',
    decision_id: 'd',
    version: 1,
    question: 'Which?',
    options: [{ id: 'a', label: 'Blue' }],
    blocking: false,
    opened_at: '2026-01-01T00:00:00Z',
  };
  const onAnswered = vi.fn();
  const card = (version: number) => (
    <QueryClientProvider client={queryClient}>
      <ReviewCommandCard command={{ ...command, version }} onAnswered={onAnswered} />
    </QueryClientProvider>
  );
  const view = render(card(1));
  fireEvent.change(screen.getByLabelText('Review note'), { target: { value: 'Keep this note' } });
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  view.rerender(card(2));
  await act(async () => finish({ advanced: false }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep this note');
  expect(screen.queryByText('Picked Blue')).toBeNull();
  expect(screen.queryByText(/phase advance is pending/)).toBeNull();
  expect(onAnswered).not.toHaveBeenCalled();
});

it('does not share an in-flight lock between different tickets that reuse a decision id', async () => {
  const finish: ((value: object) => void)[] = [];
  api.mockImplementation((path: string) =>
    path.includes('/answer') ? new Promise((resolve) => finish.push(resolve)) : Promise.resolve({ state: 'done' }),
  );
  const base = fixture;
  const onAnswered = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ReviewCommandCard
        command={{ ...base, source: 'core', ticket: '12', question: 'First ticket' }}
        onAnswered={onAnswered}
      />
      <ReviewCommandCard
        command={{ ...base, source: 'core', ticket: '13', command_id: 'c2', question: 'Second ticket' }}
        onAnswered={onAnswered}
      />
    </QueryClientProvider>,
  );
  for (const title of ['First ticket', 'Second ticket']) {
    const row = within(screen.getByRole('article', { name: title }));
    fireEvent.click(row.getByRole('button', { name: 'A, thumbs up' }));
    fireEvent.click(row.getByRole('button', { name: 'Send review' }));
  }
  expect(finish).toHaveLength(2);
  await act(async () => finish.forEach((complete) => complete({ status: 'answered' })));
  await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(2));
});
