import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NeedsYou } from './NeedsYou';
import type { TaskQuestion } from './taskFeedRows';

it('shows a question’s ticket without exposing its Command id and opens its voice session', () => {
  const session = { game_id: 'g1', game_title: 'Blobs', count: 5, snapshot: 'snapshot' };
  const command: TaskQuestion = {
    game_id: 'g1',
    game_title: 'Blobs',
    job_id: null,
    ticket: '42',
    title: 'Choose a palette',
    command_id: 'dec_0000000000000001',
    decision_id: 'dec_0000000000000001',
    version: 1,
    question: 'Which palette?',
    blocking: false,
    text_only: true,
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    opened_at: '2026-12-16T00:00:00.000Z',
    taskQuestionSession: session,
  };
  const onQuestions = vi.fn();
  const onDecision = vi.fn();
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[command]}
      directCommands={[command]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={onDecision}
      onQuestions={onQuestions}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  const row = screen.getByRole('button', { name: /Which palette\?.*ticket 42/i });
  expect(row).toHaveTextContent('2 options · Ticket 42');
  expect(row).not.toHaveTextContent(command.decision_id);
  expect(row).not.toHaveAccessibleName(new RegExp(command.decision_id));
  fireEvent.click(row);
  expect(onQuestions).toHaveBeenCalledWith(session);
  expect(onDecision).not.toHaveBeenCalled();
});
