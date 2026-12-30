import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { useWindowMenu } from '../worker-builds/window-menu';
import { NeedsYou } from './NeedsYou';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../worker-builds/ReviewInbox', () => ({
  ReviewInbox: ({ commands }: { commands: CreatorCommand[] }) => (
    <section aria-label="Review">
      {commands.map(({ question }) => (
        <p key={question}>{question}</p>
      ))}
    </section>
  ),
}));

it('keeps a keyboard-focused request focused when its game’s name arrives', () => {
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
    gameTitles: new Map<string, string>(),
    readOnlyReviewGames: [],
    error: false,
    incomplete: false,
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  screen.getByRole('button', { name: /^A road/ }).focus();
  view.rerender(<NeedsYou {...props} gameTitles={new Map([['g1', 'Helm']])} />);
  expect(screen.getByRole('heading', { name: 'Helm' })).toBeVisible();
  expect(screen.getByRole('button', { name: /^A road/ })).toHaveFocus();
});

/** The list of a chat, with one request there and one in another game. */
function openOnChat() {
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
  const onContextChange = vi.fn();
  const element = (scopeContext: { gameId: string; ticket?: string }) => (
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[make('g1', '1'), make('g2', '2')]}
      directCommands={[]}
      sessions={[]}
      scopeContext={scopeContext}
      gameTitles={
        new Map([
          ['g1', 'Helm'],
          ['g2', 'Cellar'],
        ])
      }
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onContextChange={onContextChange}
      onQuestions={vi.fn()}
    />
  );
  const view = render(element({ gameId: 'g1', ticket: '1' }));
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
  return { onContextChange, leaveChat: () => view.rerender(element({ gameId: 'g1' })) };
}

it('expands only decisions in the conversation and records its context', () => {
  const { onContextChange } = openOnChat();
  fireEvent.click(screen.getByRole('button', { name: /^Pick g1/ }));
  expect(screen.getByRole('region', { name: 'Review' })).toHaveTextContent('Pick g1');
  expect(screen.getByRole('region', { name: 'Review' })).not.toHaveTextContent('Pick g2');
  expect(onContextChange).toHaveBeenCalledWith({ gameId: 'g1', ticket: '1' });
});

it('goes on with the requests of its game when the chat it opened on closes', () => {
  openOnChat().leaveChat();
  expect(screen.getByRole('dialog', { name: 'Tasks' })).toHaveAttribute('data-task-scope', 'game');
  expect(screen.getByRole('button', { name: /^Pick g1/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Pick g2/ })).toBeNull();
});

it('is out of reach while the menu stands over a window that it opened', () => {
  openOnChat();
  act(() => useWindowMenu.setState({ over: { leave: vi.fn(), count: 0 } }));
  expect(screen.getByRole('dialog', { name: 'Tasks', hidden: true })).toHaveAttribute('inert');
  act(() => useWindowMenu.setState({ over: undefined }));
  expect(screen.getByRole('dialog', { name: 'Tasks' })).not.toHaveAttribute('inert');
});

it('opens for a link that comes while the menu is open', () => {
  const list = (initialOpen: boolean) => (
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map()}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      initialOpen={initialOpen}
      onQuestions={vi.fn()}
    />
  );
  const { rerender } = render(list(false));
  expect(screen.queryByRole('dialog', { name: 'Tasks' })).toBeNull();
  rerender(list(true));
  expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
});
