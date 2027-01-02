import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Dictation } from '@ogm/voice-client';
import { reviewApiMock, command, state, voice, renderScreen, screenRoute } from './ReviewScreen.test.fixture';

it('offers the build chat’s own call only after the review’s is found unavailable', async () => {
  state.commands = [{ ...command, pick: 'one' }];
  voice.availability = 'checking';
  const view = renderScreen();
  fireEvent.click(screen.getByRole('button', { name: 'Show in chat' }));
  expect(await screen.findByRole('group', { name: 'Message bar' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Talk about this task' })).toBeNull();

  voice.availability = 'unavailable';
  view.rerender(screenRoute());
  expect(await screen.findByRole('button', { name: 'Talk about this task' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'End voice' })).toBeNull();
});

it('unlocks picture choices when the draft request stops responding', async () => {
  vi.useFakeTimers();
  try {
    state.commands = [{ ...command, pick: 'one' }];
    reviewApiMock().mockImplementation((path) =>
      path.endsWith('/review-drafts')
        ? new Promise(() => {})
        : Promise.resolve({ drafts: [], messages: [], workerUnavailable: false }),
    );
    renderScreen();

    const choice = screen.getByRole('button', { name: 'B, thumbs up' });
    expect(choice).toBeDisabled();

    await act(async () => vi.advanceTimersByTimeAsync(10_001));
    expect(choice).toBeEnabled();
    fireEvent.click(choice);
    expect(screen.getByRole('button', { name: 'Send review' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

it('restores a saved picture draft without writing it back until edited', async () => {
  state.commands = [{ ...command, pick: 'one' }];
  const deck = { picture: 'theme', note: 'Keep the blue tones.', reReview: true, cards: [] };
  reviewApiMock().mockImplementation(async (path) =>
    path.endsWith('/review-drafts')
      ? { drafts: [{ key: 'cp_1:1', deck }] }
      : { drafts: [], messages: [], workerUnavailable: false },
  );
  renderScreen();

  const note = await screen.findByDisplayValue(deck.note);
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toHaveAttribute('aria-pressed', 'true');
  expect(reviewApiMock().mock.calls.filter(([, options]) => options?.method === 'PUT')).toEqual([]);

  fireEvent.change(note, { target: { value: 'Keep the lighter blue tones.' } });
  await waitFor(() =>
    expect(reviewApiMock().mock.calls.filter(([, options]) => options?.method === 'PUT')).toEqual([
      [
        '/games/g_1/review-drafts/cp_1%3A1',
        {
          method: 'PUT',
          json: {
            deck: {
              cards: [{ option_id: 'theme', verdict: 'like' }],
              reReview: true,
              note: 'Keep the lighter blue tones.',
            },
          },
          signal: expect.any(AbortSignal),
        },
      ],
    ]),
  );
});

it('can send a picture review when dictation never finishes', async () => {
  const supported = vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
  const start = vi.spyOn(Dictation.prototype, 'pressStart').mockImplementation(() => {});
  const stop = vi.spyOn(Dictation.prototype, 'pressEnd').mockImplementation(() => {});
  const cancel = vi.spyOn(Dictation.prototype, 'cancel').mockImplementation(() => {});
  try {
    state.commands = [{ ...command, pick: 'one' }];
    renderScreen();
    const choice = screen.getByRole('button', { name: 'B, thumbs up' });
    await waitFor(() => expect(choice).toBeEnabled());
    fireEvent.click(choice);

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Send review' })).toBeDisabled();

    await act(async () => vi.advanceTimersByTimeAsync(10_000));

    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('Dictation did not finish.');
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send review' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
    supported.mockRestore();
    start.mockRestore();
    stop.mockRestore();
    cancel.mockRestore();
  }
});

it('can close a picture review while sending is pending', async () => {
  state.commands = [{ ...command, pick: 'one' }];
  let finish!: (value: unknown) => void;
  reviewApiMock().mockImplementation((path) =>
    path.endsWith('/answer')
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve({ drafts: [], messages: [], workerUnavailable: false }),
  );
  renderScreen();

  const choice = screen.getByRole('button', { name: 'B, thumbs up' });
  await waitFor(() => expect(choice).toBeEnabled());
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByRole('button', { name: 'Send review' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('heading', { name: 'Review list' })).toBeVisible();
  await act(async () => finish({ status: 'answered' }));
});
