import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { command } from './command-review-fixture';
import { buildAnswerRows } from './answer-rows';
import { ReviewInboxAnswers } from './ReviewInboxAnswers';

it('shows each ticket’s own choice when decision IDs and versions are reused', () => {
  const first = { ...command, ticket: '1', title: 'First ticket' };
  const second = { ...command, ticket: '2', title: 'Second ticket' };
  const answers = [
    { command: first, review: { likes: ['a'], dislikes: [], optionId: 'a', choice: 'Picked First' } },
    { command: second, review: { likes: ['b'], dislikes: [], optionId: 'b', choice: 'Picked Second' } },
  ];
  render(
    <ReviewInboxAnswers
      answerRows={buildAnswerRows([], [first, second], [], answers)}
      sessionAnsweredCommands={answers}
      onShow={() => {}}
    />,
  );
  expect(within(screen.getByRole('button', { name: /First ticket/ })).getByText('First')).toBeVisible();
  expect(within(screen.getByRole('button', { name: /Second ticket/ })).getByText('Second')).toBeVisible();
});
