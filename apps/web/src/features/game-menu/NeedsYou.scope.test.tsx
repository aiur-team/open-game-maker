import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { NeedsYou } from './NeedsYou';

vi.mock('../worker-builds/ReviewInbox', () => ({
  ReviewInbox: ({ commands }: { commands: CreatorCommand[] }) => (
    <section aria-label="Review">
      {commands.map(({ question }) => (
        <p key={question}>{question}</p>
      ))}
    </section>
  ),
}));

it('keeps a keyboard-focused task focused when its build-order section arrives', () => {
  const review = {
    kind: 'round' as const,
    gameId: 'g1',
    round: { id: 'r', ticket: '1', question: 'A road', media: [] },
  };
  const props = {
    workers: [],
    reviews: [review],
    commands: [],
    targets: [],
    decisions: [],
    directCommands: [],
    sessions: [],
    gameTitles: new Map([['g1', 'Helm']]),
    readOnlyReviewGames: [],
    error: false,
    incomplete: false,
    onDecision: vi.fn(),
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  screen.getByRole('button', { name: /^A road/ }).focus();
  view.rerender(<NeedsYou {...props} sections={new Map([['g1:1', { section: 'World' }]])} />);
  expect(screen.getByRole('button', { name: /^A road/ })).toHaveFocus();
});

it('expands only decisions in the conversation and records its context', () => {
  const make = (game_id: string, ticket: string) =>
    ({
      game_id,
      decision_id: game_id,
      title: 'Pick',
      question: `Pick ${game_id}`,
      ticket,
      job_id: 'j',
      options: [],
    }) as unknown as CreatorCommand;
  const first = make('g1', '1');
  const onDecision = vi.fn(),
    onContextChange = vi.fn();
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[first, make('g2', '2')]}
      directCommands={[]}
      sessions={[]}
      scopeContext={{ gameId: 'g1', ticket: '1' }}
      gameTitles={
        new Map([
          ['g1', 'Helm'],
          ['g2', 'Cellar'],
        ])
      }
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={onDecision}
      onContextChange={onContextChange}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Pick g1/ }));
  expect(screen.getByRole('region', { name: 'Review' })).toHaveTextContent('Pick g1');
  expect(screen.getByRole('region', { name: 'Review' })).not.toHaveTextContent('Pick g2');
  expect(onDecision).not.toHaveBeenCalled();
  expect(onContextChange).toHaveBeenCalledWith({ gameId: 'g1', ticket: '1' });
});
