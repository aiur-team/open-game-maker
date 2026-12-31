import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import { PreviewCard } from './PreviewReviews';
import { rawControls } from '../../test/library-controls';

const gate = vi.hoisted(() => ({
  checked: true,
  pending: false,
  failed: false,
  words: undefined as string | undefined,
}));
vi.mock('../../features/commands-inbox/review-play-gate', () => ({ useReviewPlayGate: () => gate }));

const frame = vi.hoisted(() => ({ mount: vi.fn(), dispose: vi.fn() }));
vi.mock('../../features/editor/frame', () => ({ mountGameFrame: frame.mount }));
vi.mock('../../lib/api/client', () => ({ api: vi.fn(async () => ({ rev: 0, doc: {} })) }));

const previewCard = () => screen.getByRole('region', { name: 'Preview for task 12' });

afterEach(() => {
  cleanup();
  gate.checked = true;
  gate.pending = false;
  gate.failed = false;
  gate.words = undefined;
  queryClient.clear();
  vi.clearAllMocks();
});

it('sends checked re-review with a standalone approval without a note', async () => {
  frame.mount.mockImplementation(() => ({ dispose: frame.dispose }));
  const buildId = 'preview-00000000-0000-0000-0000-000000000000';
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId, createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/games/g/previews/12/answer', {
      method: 'POST',
      reauthenticate: true,
      json: { buildId, verdict: 'looks right', reReview: true },
    }),
  );
});

it('sends a thumbs down on a build in words, since its answer has no such verdict', async () => {
  frame.mount.mockImplementation(() => ({ dispose: frame.dispose }));
  const buildId = 'preview-00000000-0000-0000-0000-000000000000';
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId, createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Playable build' }));
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs down' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/games/g/previews/12/answer', {
      method: 'POST',
      reauthenticate: true,
      json: { buildId, verdict: 'needs work', note: 'Playable build: Thumbs down', reReview: false },
    }),
  );
  // The creator reads back their own answer, not the word it travelled as.
  expect(within(await screen.findByText(/Saved ·/u)).getByRole('img', { name: 'thumbs down' })).toBeVisible();
});

it('remounts the playable preview when a pending delivery changes the controls', async () => {
  let onState!: (state: { bridgeState: 'ready'; firstFrame: boolean; dropped: number }) => void;
  frame.mount.mockImplementation(
    ({ container, onState: update }: { container: HTMLElement; onState: typeof onState }) => {
      onState = update;
      container.append(document.createElement('iframe'));
      return { dispose: frame.dispose };
    },
  );
  const buildId = 'preview-00000000-0000-0000-0000-000000000000';
  const preview = { ticket: '12', buildId, createdAt: '2026-01-01' };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={preview} swipe />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(frame.mount).toHaveBeenCalledTimes(1));
  act(() => onState({ bridgeState: 'ready', firstFrame: true, dropped: 0 }));
  const card = previewCard();
  expect(card).toHaveAttribute('data-qa-preview-state', 'ready');
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <PreviewCard
        gameId="g"
        preview={{ ...preview, pendingMessage: `Preview review of ${buildId}: needs work.\nFix it` }}
        swipe
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(frame.mount).toHaveBeenCalledTimes(2));
  expect(card).toHaveAttribute('data-qa-preview-state', 'loading');
  expect(frame.dispose).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.review-deck-playable-frame iframe')).not.toBeNull();
  expect(screen.getByDisplayValue('Fix it')).toHaveAttribute('readonly');
});

it('retries a pending checked verdict without treating its flag as note text', async () => {
  frame.mount.mockImplementation(() => ({ dispose: frame.dispose }));
  const buildId = 'preview-00000000-0000-0000-0000-000000000000';
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard
        gameId="g"
        preview={{
          ticket: '12',
          buildId,
          createdAt: '2026-01-01',
          pendingMessage: `Preview review of ${buildId}: needs work.\nFix it\nRe-review: required.`,
        }}
      />
    </QueryClientProvider>,
  );
  const note = screen.getByDisplayValue('Fix it');
  expect(note).toHaveAttribute('readonly');
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeDisabled();
  fireEvent.change(note, { target: { value: 'A changed note' } });
  expect(note).toHaveValue('Fix it');
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Playable build' }));
  expect(screen.getByRole('button', { name: 'A, thumbs down' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Needs changes' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/games/g/previews/12/answer', {
      method: 'POST',
      reauthenticate: true,
      json: { buildId, verdict: 'needs work', note: 'Fix it', reReview: true },
    }),
  );
  expect(await screen.findByText('Fix it')).toBeVisible();
  expect(screen.queryByText('A changed note')).toBeNull();
});

it('does not mount an unchecked preview', async () => {
  gate.checked = false;
  gate.words = 'Not checked on iPhone';
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Not checked on iPhone')).toBeVisible();
  expect(previewCard()).toHaveAttribute('data-qa-preview-state', 'unchecked');
  expect(frame.mount).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
});

it('reports a pending play check as loading', async () => {
  gate.checked = false;
  gate.pending = true;
  gate.words = 'Checking on iPhone';
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Checking on iPhone')).toBeVisible();
  expect(previewCard()).toHaveAttribute('data-qa-preview-state', 'loading');
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
});

it('reports preview loading, first frame and failure to the QA check', async () => {
  let onState!: (state: { bridgeState: 'ready' | 'error'; firstFrame?: boolean; dropped: number }) => void;
  frame.mount.mockImplementation((options: { onState: typeof onState }) => {
    onState = options.onState;
    return { dispose: frame.dispose };
  });
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  const card = previewCard();
  expect(card).toHaveAttribute('data-qa-preview-state', 'playable');
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(frame.mount).toHaveBeenCalled());
  expect(card).toHaveAttribute('data-qa-preview-state', 'loading');
  act(() => onState({ bridgeState: 'ready', firstFrame: true, dropped: 0 }));
  expect(card).toHaveAttribute('data-qa-preview-state', 'ready');
  act(() => onState({ bridgeState: 'error', dropped: 0 }));
  expect(card).toHaveAttribute('data-qa-preview-state', 'error');
  expect(screen.getByText('The game did not load.')).toBeVisible();
});

// The card scrolls inside the chat's message bar, so a game under the note starts out of sight there.
it('plays the build over the card on one tap, and closes back to the same card', async () => {
  frame.mount.mockImplementation(() => ({ dispose: frame.dispose }));
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Playable build' }));
  const viewer = screen.getByRole('dialog');
  await waitFor(() => expect(frame.mount).toHaveBeenCalledTimes(1));
  expect(viewer.querySelector('.review-deck-playable-frame')).not.toBeNull();
  // The picture and its spinner stay until the game has something to show.
  expect(within(viewer).getByRole('status', { name: 'Loading game' })).toBeInTheDocument();
  const { onState } = frame.mount.mock.calls.at(-1)![0] as { onState(state: object): void };
  act(() => onState({ bridgeState: 'ready', firstFrame: true, dropped: 0 }));
  await waitFor(() => expect(viewer.querySelector('.review-play-picture')).toHaveClass('lifted'));
  fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(frame.dispose).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Open A: Playable build' })).toBeVisible();
});

it('builds the note, Re-review and verdicts from the UI library', () => {
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard gameId="g" preview={{ ticket: '12', buildId: 'preview-1', createdAt: '2026-01-01' }} />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText('Review note')).toHaveClass('input');
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toHaveClass('orb');
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveClass('k');
  expect(rawControls(document.body, ['.rv .choice', '.rv .k', '.rv .orb', '.rv .input', '.rv .btn'])).toEqual([]);
});
