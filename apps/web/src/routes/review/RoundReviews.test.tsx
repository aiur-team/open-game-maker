import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { RoundReviews } from './RoundReviews';
import { rawControls } from '../../test/library-controls';

const send = vi.fn().mockResolvedValue({ status: 'answered' });
vi.mock('../../lib/api/client', () => ({ api: (...args: unknown[]) => send(...args) }));
afterEach(() => {
  cleanup();
  send.mockReset().mockResolvedValue({ status: 'answered' });
  queryClient.clear();
});

it.each([
  ['unchecked', 'Not checked on iPhone'],
  ['checking', 'Checking on iPhone'],
  ['fail', 'iPhone check failed'],
] as const)('says a round is %s without a Play link or slice', (playCheck, words) => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RoundReviews
          gameId="game"
          rounds={[
            {
              id: 'round',
              ticket: '42',
              buildId: 'live-round',
              playUnchecked: true,
              playCheck,
              question: null,
              media: [],
            },
          ]}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  expect(screen.getByText(words)).toBeVisible();
  /* The card names the check, so it doesn't also call the build unavailable. */
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('link', { name: /^Play\b/ })).toBeNull();
  expect(screen.queryByTitle('Play the build for task 42')).toBeNull();
});

it('lets the creator play and answer a live gameplay round', async () => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RoundReviews
          gameId="game"
          rounds={[
            {
              id: 'round',
              ticket: '42',
              track: 'gameplay',
              buildId: 'live-round',
              playUrl: 'https://app.test/live/demo/42?scenario=yard',
              question: 'How does it feel?',
              media: [],
            },
          ]}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const play = screen.getByRole('link', { name: 'Play' });
  expect(play).toHaveAttribute('href', '/live/demo/42?scenario=yard');
  expect(play).toHaveTextContent(/^$/);
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/games/game/review-rounds/round/answer',
      expect.objectContaining({ json: { verdict: 'approved' } }),
    ),
  );
});

it('plays the exact commit over the card and keeps the unsent note (#5213)', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews
        gameId="game"
        rounds={[
          {
            ...{ id: 'round', ticket: '42', buildId: 'live-round', question: 'How does it feel?', media: [] },
            sliceUrl: 'https://app.test/g/game/review-play-test?build=preview-1&preview=42',
          },
        ]}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('Review note'), { target: { value: 'Jump higher' } });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(screen.getByTitle('Play the build for task 42')).toHaveAttribute(
    'src',
    '/g/game/review-play-test?build=preview-1&preview=42&start=1',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByLabelText('Review note')).toHaveValue('Jump higher');
});

it('sends a checked re-review with approval even without a note', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[{ id: 'round', ticket: '42', question: null, media: [] }]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/games/game/review-rounds/round/answer',
      expect.objectContaining({ json: { verdict: 'approved', reReview: true } }),
    ),
  );
});

it('offers playback for an audio mock', () => {
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews
        gameId="game"
        rounds={[{ id: 'round', ticket: '42', question: null, media: [{ kind: 'audio', url: '/cue.wav' }] }]}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText('Option A audio').getAttribute('src')).toBe('/cue.wav');
});

it('marks a replacement review round as new while the screen is open', async () => {
  const { rerender } = render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[{ id: 'first', ticket: '42', question: null, media: [] }]} />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('New round')).toBeNull();
  rerender(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[{ id: 'replacement', ticket: '42', question: null, media: [] }]} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('New round')).toBeVisible();
});

it('marks only the newly added round when older rounds remain visible', async () => {
  const first = { id: 'first', ticket: '42', question: 'Older?', media: [] };
  const second = { id: 'second', ticket: '42', question: 'Newer?', media: [] };
  const third = { id: 'third', ticket: '42', question: 'Newest?', media: [] };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[second, first]} />
    </QueryClientProvider>,
  );
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[second, first]} />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('New round')).toBeNull();
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[third, second, first]} />
    </QueryClientProvider>,
  );
  expect(await screen.findAllByText('New round')).toHaveLength(1);
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[third, second, first]} />
    </QueryClientProvider>,
  );
  expect(screen.getAllByText('New round')).toHaveLength(1);
});

it('shows a named concept target beside the submitted image', () => {
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews
        gameId="game"
        rounds={[
          {
            id: 'round',
            ticket: '42',
            question: null,
            media: [
              { kind: 'still', url: '/concept.png', role: 'target' },
              { kind: 'still', url: '/work.png' },
            ],
          },
        ]}
      />
    </QueryClientProvider>,
  );
  const compare = screen.getByRole('region', { name: 'Original and candidate' });
  expect(compare.querySelector('img[alt="Concept target"]')).toHaveAttribute('src', '/concept.png');
  expect(compare.querySelector('img[alt="Option B"]')).toHaveAttribute('src', '/work.png');
});

it('plays an expanded clip and sends the creator notes', async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews
        gameId="game"
        rounds={[
          {
            id: 'round',
            ticket: '42',
            question: null,
            media: [{ kind: 'clip', url: '/capture.mp4' }],
          },
        ]}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Option A' }));
  const clip = screen.getByLabelText('Option A', { selector: 'video' });
  expect(clip).toHaveAttribute('src', '/capture.mp4');
  expect(clip).toHaveProperty('loop', true);
  expect(clip).toHaveProperty('autoplay', true);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.change(screen.getByLabelText('Review note'), { target: { value: 'Keep this.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('/games/game/review-rounds/round/answer', {
      method: 'POST',
      reauthenticate: true,
      json: { verdict: 'needs_work', note: 'Keep this.', reReview: false },
    }),
  );
});

it('shows published prototype details and lets the creator submit a verdict', async () => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RoundReviews
          gameId="game"
          rounds={[
            {
              id: 'published-round',
              ticket: 'publish',
              track: 'prototype-publish',
              buildId: 'build_1',
              playUrl: 'https://app.example/g/game?mode=edit&build=build_1&scenario=wave-3',
              sliceUrl: 'https://app.example/g/game/play?build=build_1&scenario=wave-3',
              question: 'Review the published build',
              works: ['Walk around'],
              limitations: ['No attack yet'],
              decisionIds: ['enemy-lineup'],
              questions: [{ question: 'Which enemies come first?', recommendation: 'Slimes' }],
              clipStatus: 'unchecked',
              media: [],
            },
          ]}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  /* Same-tab, in-app: a target=_blank link throws a home-screen app out to the browser. */
  const play = screen.getByRole('link', { name: 'Play' });
  expect(play).toHaveAttribute('href', '/g/game?mode=edit&build=build_1&scenario=wave-3');
  expect(play).not.toHaveAttribute('target');
  /* One tap plays the reviewed slice in place, on the app's origin, past the title and its own Play button. */
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Playable build' }));
  expect(screen.getByTitle('Play the build for task publish')).toHaveAttribute(
    'src',
    '/g/game/play?build=build_1&scenario=wave-3&start=1',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText(/Walk around/)).toBeVisible();
  expect(screen.getByText(/No attack yet/)).toBeVisible();
  expect(screen.getByText(/Which enemies come first\? Recommended: Slimes/)).toBeVisible();
  expect(screen.queryByText(/enemy-lineup/)).toBeNull();
  expect(screen.getByText('Clip: unchecked')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('/games/game/review-rounds/published-round/answer', expect.anything()),
  );
});

it('reports that the agent was sent the verdict only after the reconciler confirms delivery', async () => {
  send.mockImplementation(async (path: string) =>
    path.endsWith('/status')
      ? { status: 'sent', newRound: true, nextPhase: { phase: 'build', ticket: '42' } }
      : { status: 'answered' },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[{ id: 'round', ticket: '42', question: null, media: [] }]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Review this round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Needs changes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(
    await screen.findByText('Saved · sent to agent · New round ready · Next phase: build (task 42)'),
  ).toBeVisible();
});

// #3326: a thumbs-up on a creator edit promotes it; the card follows the promotion to Live.
it.each([
  [{ step: 'live' }, 'Live'],
  [{ step: 'publishing', waitsFor: 'somebody' }, 'Goes live when nobody plays'],
  [{ step: 'publishing', waitsFor: 'unknown' }, 'Waits: can’t tell whether somebody plays'],
])('shows the promotion %o an approval started', async (promotion, text) => {
  send.mockImplementation(async (path: string) =>
    path.endsWith('/promotion')
      ? { promotion }
      : path.endsWith('/status')
        ? { status: 'sent' }
        : { status: 'answered' },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RoundReviews gameId="game" rounds={[{ id: 'round', ticket: '42', question: null, media: [] }]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByText(`Saved · sent to agent · ${text}`)).toBeVisible();
});

it('builds the note, Re-review and verdicts from the UI library', () => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RoundReviews gameId="game" rounds={[{ id: 'round', ticket: '42', question: 'Which?', media: [] }]} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  expect(screen.getByLabelText('Review note')).toHaveClass('input');
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toHaveClass('orb');
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveClass('k');
  expect(rawControls(document.body, ['.rv .choice', '.rv .k', '.rv .orb', '.rv .input', '.rv .btn'])).toEqual([]);
});

it('tells someone who may not answer the card so, instead of asking them to try again', async () => {
  send.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }));
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <RoundReviews gameId="game" rounds={[{ id: 'round', ticket: '42', question: null, media: [] }]} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have permission to answer this review.');
});
