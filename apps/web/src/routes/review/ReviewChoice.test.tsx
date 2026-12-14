import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts/browser';

import { resetReviewDrafts } from '../../features/commands-inbox/drafts';
import { ReviewChoice } from './ReviewChoice';
import { rawControls } from '../../test/library-controls';

const answer = vi.fn(async (...args: unknown[]) => void args);
vi.mock('../../features/commands-inbox/commands', () => ({ answerCommand: (...args: unknown[]) => answer(...args) }));
const command: GameCommand = {
  job_id: null,
  ticket: '42',
  title: 'Pick a look',
  command_id: 'command',
  decision_id: 'decision',
  version: 1,
  question: 'Which?',
  options: [
    { id: 'red', label: 'Red' },
    { id: 'blue', label: 'Blue' },
  ],
  blocking: false,
  opened_at: '2026-11-13T00:00:00.000Z',
};
const multiCommand: GameCommand = {
  ...command,
  pick: 'many',
  options: [...command.options, { id: 'green', label: 'Green' }],
};
afterEach(() => {
  resetReviewDrafts();
  answer.mockClear();
});

describe('review choices', () => {
  it('locks the note and checkbox while the answer is sending', async () => {
    answer.mockImplementationOnce(() => new Promise<undefined>(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewChoice gameId="g_1" command={command} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose B: Blue' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Re-review' })).toBeDisabled());
    expect(screen.getByLabelText('Note (optional)')).toBeDisabled();
  });
  it('sends the selected letter and optional note to the command', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewChoice gameId="g_1" command={command} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'More contrast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose B: Blue' }));
    await waitFor(() =>
      expect(answer).toHaveBeenCalledWith('g_1', command, 'blue', {
        likes: ['blue'],
        dislikes: [],
        notes: 'More contrast',
        reReview: false,
      }),
    );
  });

  it('sends every multi-pick verdict and per-option reason to the command', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewChoice gameId="g_1" command={multiCommand} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getAllByText('Like')[0]!);
    fireEvent.click(screen.getAllByText('Like')[1]!);
    fireEvent.click(screen.getAllByText('Dislike')[2]!);
    fireEvent.change(screen.getByLabelText('Note for B (optional)'), { target: { value: 'Too dark' } });
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Keep both' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
    await waitFor(() =>
      expect(answer).toHaveBeenCalledWith('g_1', multiCommand, 'red', {
        likes: ['red', 'blue'],
        dislikes: [{ option_id: 'green' }],
        liked_notes: [{ option_id: 'blue', reason: 'Too dark' }],
        notes: 'Keep both',
        reReview: false,
      }),
    );
  });

  it('sends an empty verdict map and the note for None', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewChoice gameId="g_1" command={multiCommand} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'None fit' } });
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    await waitFor(() =>
      expect(answer).toHaveBeenCalledWith('g_1', multiCommand, 'red', {
        likes: [],
        dislikes: [],
        notes: 'None fit',
        reReview: false,
      }),
    );
  });

  it('sends a note attached to a liked option', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewChoice gameId="g_1" command={multiCommand} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getAllByText('Like')[0]!);
    fireEvent.change(screen.getByLabelText('Note for A (optional)'), { target: { value: 'Favorite color' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
    await waitFor(() =>
      expect(answer).toHaveBeenCalledWith('g_1', multiCommand, 'red', {
        likes: ['red'],
        dislikes: [],
        liked_notes: [{ option_id: 'red', reason: 'Favorite color' }],
        reReview: false,
      }),
    );
  });
});

it('includes the re-review choice with a needs-work answer', async () => {
  const reviewCommand = { ...command, options: [{ id: 'needs_work', label: 'Needs changes' }] };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g_1" command={reviewCommand} />
    </QueryClientProvider>,
  );
  const checkbox = screen.getByRole('checkbox', { name: 'Re-review' });
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Choose A: Needs changes' }));
  await waitFor(() =>
    expect(answer).toHaveBeenCalledWith('g_1', reviewCommand, 'needs_work', {
      likes: ['needs_work'],
      dislikes: [],
      reReview: true,
    }),
  );
});

it('builds the letter choices and note from the UI library', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g_1" command={command} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Choose A: Red' })).toHaveClass('ogm-glass-button');
  expect(screen.getByLabelText('Note (optional)')).toHaveClass('ogm-glass-input');
  expect(rawControls()).toEqual([]);
});

it('shows a vote as the solid library button and the rest as glass', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g_1" command={multiCommand} />
    </QueryClientProvider>,
  );
  const like = screen.getAllByRole('button', { name: 'Like' })[0]!;
  expect(like).toHaveClass('ogm-glass-button', 'ogm-tone-glass');
  fireEvent.click(like);
  expect(like).toHaveClass('ogm-tone-go');
  fireEvent.click(screen.getAllByRole('button', { name: 'Dislike' })[1]!);
  expect(screen.getAllByRole('button', { name: 'Dislike' })[1]).toHaveClass('ogm-tone-danger');
  expect(screen.getByRole('button', { name: 'Send review' })).toHaveClass('ogm-glass-button');
  expect(rawControls()).toEqual([]);
});
