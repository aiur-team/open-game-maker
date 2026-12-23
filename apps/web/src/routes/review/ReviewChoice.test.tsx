import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts/browser';

import { resetReviewDrafts } from '../../features/commands-inbox/drafts';
import { ReviewChoice } from './ReviewChoice';
import { rawControls } from '../../test/library-controls';

const answer = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 'answered' }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: (path: string, options?: unknown) =>
    path.endsWith('/answer') ? answer(path, options) : Promise.resolve({ drafts: [], scenes: [] }),
}));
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
  cleanup();
  resetReviewDrafts();
  answer.mockReset().mockResolvedValue({ status: 'answered' });
});

const show = (value = command) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewChoice gameId="g_1" command={value} />
    </QueryClientProvider>,
  );
const vote = (name: string) => fireEvent.click(screen.getByRole('button', { name: `${name}, thumbs up` }));
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
const note = (value: string) => fireEvent.change(screen.getByLabelText('Review note'), { target: { value } });
const expectAnswer = (option_id: string, review: object) =>
  waitFor(() =>
    expect(answer).toHaveBeenCalledWith(
      '/games/g_1/commands/decision/answer',
      expect.objectContaining({ json: { option_id, version: 1, review } }),
    ),
  );

function optionNote(letter: string, label: string, reason?: string, down = false) {
  fireEvent.click(screen.getByRole('button', { name: `Open ${letter}: ${label}` }));
  const viewer = within(screen.getByRole('dialog', { name: label }));
  if (down) fireEvent.click(viewer.getByRole('button', { name: `${letter}, thumbs down` }));
  if (reason) fireEvent.change(viewer.getByLabelText(`Note on ${letter}`), { target: { value: reason } });
  fireEvent.click(viewer.getByRole('button', { name: 'Close' }));
}

describe('review choices', () => {
  it('locks the note and recycle toggle while the answer is sending', async () => {
    let finish!: (value: unknown) => void;
    answer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    show();
    vote('B');
    send();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ask for another round' })).toBeDisabled());
    expect(screen.getByLabelText('Review note')).toBeDisabled();
    finish({ status: 'answered' });
    await screen.findByRole('status');
  });

  it('sends the selected letter and optional note to the command', async () => {
    show();
    note('More contrast');
    vote('B');
    send();
    await expectAnswer('blue', { likes: ['blue'], dislikes: [], notes: 'More contrast', reReview: false });
  });

  it('sends every multi-pick verdict and per-option reason to the command', async () => {
    show(multiCommand);
    vote('A');
    vote('B');
    optionNote('B', 'Blue', 'Too dark');
    optionNote('C', 'Green', undefined, true);
    note('Keep both');
    send();
    await expectAnswer('red', {
      likes: ['red', 'blue'],
      dislikes: [{ option_id: 'green' }],
      liked_notes: [{ option_id: 'blue', reason: 'Too dark' }],
      notes: 'Keep both',
      reReview: false,
    });
  });

  it('sends an empty verdict map with a note-only answer', async () => {
    show(multiCommand);
    note('None fit');
    send();
    await expectAnswer('red', { likes: [], dislikes: [], notes: 'None fit', reReview: false });
  });

  it('sends a note attached to a liked option', async () => {
    show(multiCommand);
    vote('A');
    optionNote('A', 'Red', 'Favorite color');
    send();
    await expectAnswer('red', {
      likes: ['red'],
      dislikes: [],
      liked_notes: [{ option_id: 'red', reason: 'Favorite color' }],
      reReview: false,
    });
  });
});

it('includes the re-review choice with a needs-work option', async () => {
  show({ ...command, options: [{ id: 'needs_work', label: 'Needs changes' }] });
  const toggle = screen.getByRole('button', { name: 'Ask for another round' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(toggle);
  vote('A');
  send();
  await expectAnswer('needs_work', { likes: ['needs_work'], dislikes: [], reReview: true });
});

it('builds the letter choices and note from the UI library', () => {
  show();
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveClass('k');
  expect(screen.getByLabelText('Review note')).toHaveClass('input');
  expect(rawControls(document.body, ['.rv .choice', '.rv .k', '.rv .orb', '.rv .input'])).toEqual([]);
});

it('shows all three vote states with the shared review choice', () => {
  show(multiCommand);
  const like = screen.getByRole('button', { name: 'A, thumbs up' });
  expect(like).toHaveAttribute('aria-pressed', 'false');
  vote('A');
  expect(like).toHaveClass('up');
  optionNote('B', 'Blue', undefined, true);
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveClass('down');
  expect(screen.getByRole('button', { name: 'Send review' })).toHaveClass('orb', 'send');
});
