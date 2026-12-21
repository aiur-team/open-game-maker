import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewDeck } from './ReviewDeck';
import { markSent, reopenDraft, resetReviewDrafts, useIsSent, usePictureChoiceDraft, useSentChoice } from './drafts';
import { deckCommand } from './review-deck-fixture';
import { readSessionCommands, scopedAnswerKey } from '../worker-builds/useAnsweredReviews';
import { renderHook } from '@testing-library/react';
import { ApiError } from '../../lib/api/client';

const answer = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(async (path: string, options: unknown) =>
    path.endsWith('/answer') ? answer(path, options) : { drafts: [] },
  ),
}));

const command = deckCommand({
  options: [{ id: 'v1', label: 'Voice one', media: { url: '/voice.png', width: 8, height: 8, kind: 'image' } }],
});
const owner = { creatorId: 'u1', sessionId: 's1' };
function renderDeck(onAnswered = vi.fn(), correcting = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    onAnswered,
    ...render(
      <QueryClientProvider client={client}>
        <ReviewDeck gameId="g" command={command} owner={owner} onAnswered={onAnswered} correcting={correcting} />
      </QueryClientProvider>,
    ),
  };
}

afterEach(() => {
  cleanup();
  resetReviewDrafts();
  sessionStorage.clear();
  answer.mockReset();
});

it('keeps a delayed ledger answer in this session and binds the request to the creator', async () => {
  answer.mockRejectedValue(new ApiError(503, { error: 'review_ledger_pending' }));
  renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(readSessionCommands(scopedAnswerKey('u1', 's1'))).toHaveLength(1));
  expect(answer).toHaveBeenCalledWith(
    '/jobs/j_1/commands/cp_1/answer',
    expect.objectContaining({ expectedUserId: 'u1', json: expect.objectContaining({ expected_version: 3 }) }),
  );
  expect(readSessionCommands(scopedAnswerKey('u1', 's1'))).toMatchObject([
    {
      command: { decision_id: command.decision_id },
      review: { choice: 'Picked Voice one', optionId: 'v1' },
      awaitingLedger: true,
    },
  ]);
  expect(readSessionCommands(scopedAnswerKey('other', 's1'))).toEqual([]);
});

it('keeps one pending request across reopening and shows its accepted result', async () => {
  let finish!: (value: 'sent') => void;
  answer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  first.unmount();
  const second = renderDeck();
  expect(answer).toHaveBeenCalledTimes(1);
  await act(async () => finish('sent'));
  expect(first.onAnswered).not.toHaveBeenCalled();
  await waitFor(() => expect(second.onAnswered).toHaveBeenCalledWith('Picked Voice one'));
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  expect(answer).toHaveBeenCalledTimes(1);
  expect(renderHook(() => useIsSent(command)).result.current).toBe(true);
});

it('opens a saved answer for correction without reporting the old answer as new', async () => {
  markSent(command, 'None of these');
  reopenDraft(command);
  answer.mockResolvedValue('sent');
  const view = renderDeck(vi.fn(), true);
  expect(view.onAnswered).not.toHaveBeenCalled();
  expect(renderHook(() => useIsSent(command)).result.current).toBe(true);
  expect(renderHook(() => useSentChoice(command)).result.current).toBe('None of these');
  expect(answer).not.toHaveBeenCalled();

  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(view.onAnswered).toHaveBeenCalledExactlyOnceWith('Picked Voice one'));
  expect(renderHook(() => useSentChoice(command)).result.current).toBe('Picked Voice one');
  expect(answer).toHaveBeenCalledTimes(1);
});

it('keeps a correction pending across another reopen without sending twice', async () => {
  let finish!: (value: 'sent') => void;
  answer.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  markSent(command, 'None of these');
  reopenDraft(command);
  const first = renderDeck(vi.fn(), true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  first.unmount();

  expect(reopenDraft(command)).toBe(false);
  const second = renderDeck(vi.fn(), true);
  expect(screen.queryByRole('button', { name: 'A, thumbs up' })).toBeNull();
  expect(second.onAnswered).not.toHaveBeenCalled();
  await act(async () => finish('sent'));
  await waitFor(() => expect(second.onAnswered).toHaveBeenCalledExactlyOnceWith('Picked Voice one'));
  expect(answer).toHaveBeenCalledTimes(1);
});

it('allows a fresh correction after a previous correction failed', async () => {
  answer.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('sent');
  markSent(command, 'None of these');
  reopenDraft(command);
  const first = renderDeck(vi.fn(), true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('did not send');
  first.unmount();

  reopenDraft(command);
  const second = renderDeck(vi.fn(), true);
  expect(screen.queryByRole('alert')).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(second.onAnswered).toHaveBeenCalledExactlyOnceWith('Picked Voice one'));
  expect(answer).toHaveBeenCalledTimes(2);
});

it('does not save a choice when the expected creator is rejected', async () => {
  answer.mockRejectedValue(new Error('account changed'));
  const view = renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('did not send');
  expect(view.onAnswered).not.toHaveBeenCalled();
  expect(readSessionCommands(scopedAnswerKey('u1', 's1'))).toEqual([]);
});

it('keeps the submitted deck choice instead of an earlier skipped picture', async () => {
  answer.mockResolvedValue('sent');
  const picture = renderHook(() => usePictureChoiceDraft(command));
  act(() => picture.result.current[1]('different-picture'));
  renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(renderHook(() => useIsSent(command)).result.current).toBe(true));
  expect(renderHook(() => useSentChoice(command)).result.current).toBe('Picked Voice one');
});

it('ignores a late response after the draft store has been reset', async () => {
  let finish!: (value: 'sent') => void;
  answer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  first.unmount();
  resetReviewDrafts();
  renderDeck();
  await act(async () => finish('sent'));
  expect(renderHook(() => useIsSent(command)).result.current).toBe(false);
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
});

it('shows a retry explanation when a closed pending review fails', async () => {
  let fail!: (error: Error) => void;
  answer.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const first = renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  first.unmount();
  await act(async () => fail(new Error('offline')));
  renderDeck();
  await waitFor(() => expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled());
  expect(answer).toHaveBeenCalledTimes(1);
});
