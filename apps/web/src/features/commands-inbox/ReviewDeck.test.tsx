import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewDeck } from './ReviewDeck';
import { deckCommand } from './review-deck-fixture';
import { resetReviewDrafts } from './drafts';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../worker-builds/TicketScenes', () => ({ TicketScenes: () => null }));
const command = deckCommand({
  job_id: null,
  options: [
    { id: 'a', label: 'Wide bend', media: { url: '/a.png', width: 400, height: 300, kind: 'image' } },
    { id: 'b', label: 'Tight bend', media: { url: '/b.png', width: 400, height: 300, kind: 'image' } },
  ],
});

function renderDeck(onAnswered = vi.fn()) {
  api.mockResolvedValue({});
  return {
    onAnswered,
    ...render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewDeck gameId="g" command={command} onAnswered={onAnswered} />
      </QueryClientProvider>,
    ),
  };
}
afterEach(() => {
  cleanup();
  resetReviewDrafts();
  api.mockReset();
});

it('uses the shared card with both choices on the review page and explicitly sends the selected verdict', async () => {
  const { onAnswered } = renderDeck();
  expect(document.querySelectorAll('[data-review-card]')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Open A: Wide bend' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Open B: Tight bend' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(api.mock.calls.filter(([path]) => path.endsWith('/answer'))).toHaveLength(0);
  fireEvent.change(screen.getByRole('textbox', { name: 'Review note' }), { target: { value: 'Keep the wide bend' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(onAnswered).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledWith(
    '/games/g/commands/d_1/answer',
    expect.objectContaining({
      method: 'POST',
      json: expect.objectContaining({
        option_id: 'a',
        version: 3,
        review: expect.objectContaining({
          likes: ['a'],
          dislikes: [],
          notes: 'Keep the wide bend',
          reReview: true,
        }),
      }),
    }),
  );
});

it('opens the picture viewer, steps to the next option, and retains the draft after a failed send', async () => {
  renderDeck();
  api.mockImplementation(async (path: string) => {
    if (path.endsWith('/answer')) throw new Error('offline');
    return {};
  });
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Wide bend' }));
  const viewer = screen.getByRole('dialog');
  expect(within(viewer).getByRole('img', { name: 'Wide bend' })).toBeVisible();
  fireEvent.click(within(viewer).getByRole('button', { name: 'Next' }));
  fireEvent.click(within(viewer).getByRole('button', { name: 'B, thumbs down' }));
  fireEvent.change(within(viewer).getByRole('textbox', { name: 'Note on B' }), { target: { value: 'Too tight' } });
  fireEvent.click(within(viewer).getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
  expect(within(viewer).getByRole('button', { name: 'B, thumbs down' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(viewer).getByRole('textbox', { name: 'Note on B' })).toHaveValue('Too tight');
});

// The server keeps a note only with its option's vote, so this one must wait in the tab.
it('keeps a picture’s note without a vote when the creator comes back to the question', () => {
  const { unmount } = renderDeck();
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Wide bend' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Note on A' }), { target: { value: 'Moss on the wall' } });
  unmount();
  renderDeck();
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Wide bend' }));
  expect(screen.getByRole('textbox', { name: 'Note on A' })).toHaveValue('Moss on the wall');
});
