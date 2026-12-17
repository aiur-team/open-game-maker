import { fireEvent, render, screen } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';
import { EditMenuTaskRows } from './EditMenuTaskRows';
import type { ReviewCard } from './model';

it('shows a linked round’s ticket without exposing its Command ids', () => {
  const command: CreatorCommand = {
    game_id: 'g_00000000-0000-4000-8000-000000000002',
    game_title: 'Game',
    job_id: null,
    ticket: '42',
    title: 'Sky',
    command_id: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    decision_id: 'dec_0123456789abcdef',
    version: 1,
    question: 'Which sky?',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
    blocking: false,
    opened_at: '2026-12-16T00:00:00.000Z',
  };
  const card: ReviewCard = {
    key: 'game:round:round-1',
    title: 'Which sky?',
    sub: 'Round 1',
    review: {
      kind: 'round',
      gameId: command.game_id,
      round: { id: 'round-1', ticket: '42', question: 'Which sky?', media: [] },
      taskCommand: command,
    },
  };
  const onReview = vi.fn();
  render(<EditMenuTaskRows cards={[card]} decisions={[]} onReview={onReview} onDecision={vi.fn()} />);
  const row = screen.getByRole('button', { name: /Which sky\?.*ticket 42/i });
  expect(row).toHaveTextContent('Round 1 · Ticket 42');
  expect(row).not.toHaveTextContent('dec_0123456789abcdef');
  expect(row).not.toHaveAccessibleName(/dec_0123456789abcdef/);
  expect(row).not.toHaveTextContent('cp_01ARZ3NDEKTSV4RRFFQ69G5FAV');
  fireEvent.click(row);
  expect(onReview).toHaveBeenCalledWith(card);
});
