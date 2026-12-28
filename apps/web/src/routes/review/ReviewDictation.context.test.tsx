import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { Dictation } from '@ogm/voice-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { ReviewCard } from '../../features/worker-builds/ReviewCard';
import { useReviewDictationTarget } from '../../features/worker-builds/useReviewDictationTarget';
import { PreviewCard } from './PreviewReviews';
import { RoundCard } from './RoundReviews';

vi.mock('../../lib/api/client', () => ({ api: vi.fn(async () => ({ rev: 0, doc: {} })) }));
vi.mock('../../features/commands-inbox/review-play-gate', () => ({
  useReviewPlayGate: () => ({ checked: false, pending: false, failed: false }),
}));

const creatorId = 'creator';
const gameId = 'game';
const dictationTarget = { kind: 'edit' as const, creator_id: creatorId, game_id: gameId, session_id: 'session' };

beforeEach(() => {
  vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

it.each(['recording', 'transcribing'])(
  'resets per-picture dictation when moving forward while %s',
  (phase) => {
    vi.spyOn(Dictation.prototype, 'pressStart').mockImplementation(() => {});
    vi.spyOn(Dictation.prototype, 'pressEnd').mockImplementation(() => {});
    const cancel = vi.spyOn(Dictation.prototype, 'cancel').mockImplementation(() => {});
    render(
      <ReviewCard
        title="Which door?"
        items={[
          { id: 'a', label: 'Round', image: '/a.png' },
          { id: 'b', label: 'Square', image: '/b.png' },
        ]}
        onSubmit={vi.fn()}
        dictationTarget={dictationTarget}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open A: Round' }));
    fireEvent.change(screen.getByLabelText('Note on A'), { target: { value: 'Keep the arch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    if (phase === 'transcribing') fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
    expect(screen.getByLabelText('Note on A')).toBeDisabled();
    const previousCancels = cancel.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(cancel.mock.calls).toHaveLength(previousCancels + 1);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
    expect(screen.getByLabelText('Note on B')).toBeEnabled();
    expect(screen.getByLabelText('Note on B')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByLabelText('Note on A')).toHaveValue('Keep the arch');
  },
  15_000,
);

// Opening a picture or leaving for the chat is part of answering, so it must not cost the creator what they just said.
it('keeps what was heard when a picture is opened or the card is left', () => {
  vi.spyOn(Dictation.prototype, 'pressStart').mockImplementation(() => {});
  vi.spyOn(Dictation.prototype, 'cancel').mockImplementation(() => {});
  let hear: (text: string) => void = () => {};
  vi.spyOn(Dictation.prototype, 'on').mockImplementation((event, listener) => {
    if (event === 'transcript') hear = (text) => listener({ kind: 'partial', text } as never);
    return () => {};
  });
  const onDraftChange = vi.fn();
  const { unmount } = render(
    <ReviewCard
      title="Which door?"
      items={[{ id: 'a', label: 'Round', image: '/a.png' }]}
      onSubmit={vi.fn()}
      onDraftChange={onDraftChange}
      dictationTarget={dictationTarget}
      advanceLabel="Approve → Build"
    />,
  );
  const advance = screen.getByRole('button', { name: 'Approve → Build' });
  expect(advance).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
  // An approval has no note, so it waits for the words that are still coming.
  expect(advance).toBeDisabled();
  act(() => hear('Make it red'));
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByLabelText('Review note')).toHaveValue('Make it red');
  fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
  act(() => hear('and round'));
  unmount();
  expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ note: 'Make it red and round' }));
});

it('offers dictation in both standalone review adapters for a signed-in creator', () => {
  const { rerender } = render(
    <QueryClientProvider client={queryClient}>
      <RoundCard
        gameId={gameId}
        creatorId={creatorId}
        round={{ id: 'round', ticket: '12', question: 'Which door?', media: [] }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
  const preview = { ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' };
  rerender(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId={gameId} creatorId={creatorId} preview={preview} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
  rerender(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId={gameId} preview={preview} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
});

it('uses a stable edit dictation target for a game-scoped review', () => {
  const { result, rerender } = renderHook(() => useReviewDictationTarget(gameId, creatorId));
  expect(result.current).toEqual({ ...dictationTarget, session_id: expect.any(String) });
  const session = result.current;
  rerender();
  expect(result.current).toBe(session);
});
