import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameCommand } from '@ogm/contracts/browser';
import { resetReviewDrafts, useIsSent, useSentChoice } from '../../features/commands-inbox/drafts';
import { ReviewChoice } from './ReviewChoice';

const answer = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: (path: string, options?: unknown) =>
    path.endsWith('/answer') ? answer(path, options) : Promise.resolve({ drafts: [], scenes: [] }),
}));
const command: GameCommand = {
  job_id: null,
  ticket: '1',
  title: 'Choose',
  command_id: 'c',
  decision_id: 'd',
  version: 1,
  question: 'Which?',
  options: [{ id: 'a', label: 'Blue' }],
  blocking: false,
  opened_at: '2026-01-01T00:00:00Z',
};
afterEach(() => {
  cleanup();
  resetReviewDrafts();
  answer.mockReset();
});

it('binds the request to the creator and ignores a late answer after sign-out', async () => {
  let finish!: (value: 'sent') => void;
  answer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const client = new QueryClient();
  const first = render(
    <QueryClientProvider client={client}>
      <ReviewChoice gameId="g" command={command} creatorId="u1" sessionId="s1" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(answer).toHaveBeenCalledWith(
      '/games/g/commands/d/answer',
      expect.objectContaining({ expectedUserId: 'u1' }),
    ),
  );
  first.unmount();
  resetReviewDrafts();
  render(
    <QueryClientProvider client={client}>
      <ReviewChoice gameId="g" command={command} creatorId="u2" sessionId="s2" />
    </QueryClientProvider>,
  );
  await act(async () => finish('sent'));
  expect(renderHook(() => useIsSent(command)).result.current).toBe(false);
});

it('disables answer buttons while the creator session is unknown', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g" command={command} disabled />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('button', { name: 'A, thumbs up' })).toBeNull();
});

it('names a rejection in the saved choice', async () => {
  answer.mockResolvedValue('sent');
  const multiple = { ...command, pick: 'many' as const };
  const choice = renderHook(() => useSentChoice(multiple));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g" command={multiple} creatorId="u1" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Blue' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs down' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs down' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(choice.result.current).toBe('Thumbs down'));
});
