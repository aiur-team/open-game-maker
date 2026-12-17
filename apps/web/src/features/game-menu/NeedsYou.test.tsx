import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { NeedsYou } from './NeedsYou';
import { rawControls } from './raw-controls.testing';

vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: vi.fn(async (_path: string, options: { method: string }) =>
    options.method === 'POST' ? { id: 'dismissal', remainingMs: 5000 } : { status: 'restored' },
  ),
}));

vi.mock('../worker-builds/ReviewInbox', () => ({
  ReviewInbox: ({
    initialTarget,
    initialCommand,
    onBusyChange,
    onClose,
  }: {
    initialTarget?: { title: string };
    initialCommand?: { title: string };
    onBusyChange?(busy: boolean): void;
    onClose(): void;
  }) => (
    <div>
      Opened {initialTarget?.title ?? initialCommand?.title}
      <button onClick={() => onBusyChange?.(true)}>Send</button>
      <button onClick={onClose}>Close detail</button>
    </div>
  ),
}));

it('shows the age of a round beside its question', () => {
  const postedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  render(
    <NeedsYou
      workers={[]}
      reviews={[
        {
          kind: 'round',
          gameId: 'g1',
          round: { id: 'r1', ticket: '42', question: 'Does this work?', postedAt, media: [] },
        },
      ]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  expect(screen.getByRole('button', { name: /^Does this work\?/ })).toHaveTextContent('3h');
});

it('switches from this conversation to its game and all games, keeping earlier verdicts in the conversation', () => {
  const review = (gameId: string, ticket: string, question: string) => ({
    kind: 'round' as const,
    gameId,
    round: { id: `${gameId}-${ticket}`, ticket, question, media: [] },
  });
  render(
    <NeedsYou
      workers={[]}
      reviews={[review('g1', '1', 'Forest road'), review('g1', '2', 'Knight'), review('g2', '1', 'Dungeon')]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      scopeContext={{ gameId: 'g1', ticket: '1', title: 'Road' }}
      sections={
        new Map([
          ['g1:1', { part: 'World', section: 'Looks' }],
          ['g1:2', { part: 'Characters', section: 'Looks' }],
          ['g2:1', { part: 'World', section: 'Looks' }],
        ])
      }
      history={[
        { id: 'old', title: 'Earlier road', choice: 'Picked Golden path', summary: 'Approved · Round 1', at: '' },
      ]}
      gameTitles={
        new Map([
          ['g1', 'Helm'],
          ['g2', 'Cellar'],
        ])
      }
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 3 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByRole('button', { name: 'This chat' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(list).getByRole('button', { name: /^Forest road/ })).toBeVisible();
  expect(within(list).queryByRole('button', { name: /^Knight/ })).toBeNull();
  expect(within(list).getByRole('region', { name: 'Earlier rounds' })).toHaveTextContent('Approved');
  expect(within(list).getByText('Golden path')).toHaveClass('ogm-status-done');
  expect(within(list).queryByText('Picked Golden path')).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: 'Helm' }));
  expect(within(list).getByRole('region', { name: 'World' })).toHaveTextContent('Forest road');
  expect(within(list).getByRole('region', { name: 'Characters' })).toHaveTextContent('Knight');
  expect(within(list).queryByText('Earlier road')).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: 'All games' }));
  const looks = within(list).getByRole('region', { name: 'Looks' });
  expect(within(looks).getByRole('button', { name: /Dungeon, Cellar/ })).toBeVisible();
  expect(within(looks).getByRole('button', { name: /Forest road, Helm/ })).toBeVisible();
});

it('dismisses and restores a voice session', async () => {
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[
        {
          game_id: 'g1',
          game_title: 'Blobs',
          count: 5,
          snapshot: 'snapshot',
          opened_at: new Date(Date.now() - 3600000).toISOString(),
        },
      ]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: /Tasks, 1 open/ })).toHaveClass('ogm-glass-menu-item');
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  expect(screen.getByRole('button', { name: /Quick voice chat.*questions/ })).toHaveTextContent('1h');
  // Core #2423: Back and Dismiss are library orbs; only the swipe rows' hit areas stay their own markup.
  expect(screen.getByRole('button', { name: 'Back to menu' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Dismiss: Quick voice chat' })).toHaveClass('ogm-glass-orb');
  expect(rawControls(document.body, ['.game-menu-rev'])).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Quick voice chat' }));
  expect(screen.queryByRole('button', { name: /Quick voice chat.*questions/ })).toBeNull();
  const undo = await screen.findByRole('button', { name: 'Undo' });
  expect(undo).toHaveClass('ogm-glass-button');
  expect(undo.closest('[role="status"]')).toHaveClass('ogm-glass-toast');
  fireEvent.click(undo);
  expect(await screen.findByRole('button', { name: /Quick voice chat.*questions/ })).toBeVisible();
});

it('shows a new voice session when its question snapshot changes', async () => {
  const session = { game_id: 'g1', game_title: 'Blobs', count: 5, snapshot: 'old' };
  const props = {
    workers: [],
    reviews: [],
    commands: [],
    targets: [],
    decisions: [],
    directCommands: [],
    sessions: [session],
    gameTitles: new Map([['g1', 'Blobs']]),
    readOnlyReviewGames: [],
    error: false,
    incomplete: false,
    onDecision: vi.fn(),
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Quick voice chat' }));
  await screen.findByRole('button', { name: 'Undo' });
  view.rerender(<NeedsYou {...props} sessions={[{ ...session, count: 6, snapshot: 'new' }]} />);
  expect(screen.getByRole('button', { name: /Quick voice chat.*6 questions/ })).toBeVisible();
});

it('dismisses and restores a standalone command', async () => {
  const command = {
    game_id: 'g1',
    game_title: 'Blobs',
    decision_id: 'd1',
    command_id: 'd1',
    job_id: null,
    version: 2,
    title: 'Question',
    question: 'Ready?',
    ticket: '42',
    options: [{ id: 'a', label: 'A' }],
    blocking: false,
    opened_at: '2026-01-01T00:00:00Z',
  } as CreatorCommand;
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[command]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Ready?' }));
  expect(screen.queryByRole('button', { name: /^Ready\?/ })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(await screen.findByRole('button', { name: /^Ready\?/ })).toBeVisible();
});

it('dismisses a round by swiping and restores it on undo', async () => {
  render(
    <NeedsYou
      workers={[]}
      reviews={[{ kind: 'round', gameId: 'g1', round: { id: 'r1', ticket: '42', question: 'Ready?', media: [] } }]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  const card = screen.getByRole('button', { name: /^Ready\?/ });
  const row = card.parentElement!;
  fireEvent.touchStart(row, { touches: [{ clientX: 200, clientY: 100 }] });
  fireEvent.touchMove(row, { touches: [{ clientX: 160, clientY: 100 }] });
  expect(card).toHaveStyle({ transform: 'translateX(-40px)' });
  expect(row).toHaveAttribute('data-swipe');
  fireEvent.touchEnd(row, { changedTouches: [{ clientX: 100, clientY: 100 }] });
  expect(screen.queryByRole('button', { name: /^Ready\?/ })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(await screen.findByRole('button', { name: /^Ready\?/ })).toBeVisible();
});

it('opens grouped reviews from the counted menu entry', () => {
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[{ source: 'core', ticket: '42', title: 'Menu prototype' }]}
      decisions={[]}
      directCommands={[]}
      sessions={[{ game_id: 'g1', game_title: 'Blobs', count: 4, snapshot: 'snapshot' }]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 2 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(list.parentElement).toBe(document.body);
  expect(list).toHaveAttribute('data-studio-menu-boundary');
  expect(list).toHaveAttribute('data-gm-overlay-allowed');
  expect(within(list).getByRole('button', { name: 'Back to menu' })).toHaveFocus();
  fireEvent.keyDown(within(list).getByRole('button', { name: 'Back to menu' }), { key: 'Tab', shiftKey: true });
  expect(within(list).getByRole('button', { name: 'Dismiss: Quick voice chat' })).toHaveFocus();
  expect(within(list).getByRole('region', { name: 'Other' })).toHaveTextContent('Blobs');
  expect(within(list).getByRole('region', { name: 'Other' })).toHaveTextContent('4 questions');
  fireEvent.click(within(list).getByRole('button', { name: /Menu prototype/ }));
  expect(screen.getByText('Opened Menu prototype')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close detail' }));
  expect(within(list).getByRole('button', { name: /Menu prototype/ })).toHaveFocus();
  fireEvent.click(within(list).getByRole('button', { name: /Menu prototype/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(within(list).getByRole('button', { name: 'Back to menu' })).toBeDisabled();
  expect(within(list).getByRole('button', { name: /Quick voice chat.*questions/ })).toBeDisabled();
});

it('returns focus to Back if the selected review disappears', () => {
  const props = {
    workers: [],
    reviews: [],
    commands: [],
    decisions: [],
    directCommands: [],
    sessions: [],
    gameTitles: new Map<string, string>(),
    readOnlyReviewGames: [],
    error: false,
    incomplete: false,
    onDecision: vi.fn(),
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} targets={[{ source: 'core', ticket: '42', title: 'Menu prototype' }]} />);
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /Menu prototype/ }));
  view.rerender(<NeedsYou {...props} targets={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close detail' }));
  expect(screen.getByRole('button', { name: 'Back to menu' })).toHaveFocus();
});

it('opens audio-only choices in the review player', () => {
  const command = {
    game_id: 'g1',
    game_title: 'Blobs',
    decision_id: 'd1',
    title: 'Voice choices',
    question: 'Voice choices',
    ticket: null,
    options: [{ id: 'a', label: 'A', audio: { url: '/voice.mp3' } }],
  } as unknown as CreatorCommand;
  const onDecision = vi.fn();
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[command]}
      targets={[]}
      decisions={[]}
      directCommands={[command]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={onDecision}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Voice choices/ }));
  expect(screen.getByText('Opened Voice choices')).toBeVisible();
  expect(onDecision).not.toHaveBeenCalled();
});

it('opens ordinary creator questions in their decision deck', () => {
  const command = {
    game_id: 'g1',
    game_title: 'Blobs',
    decision_id: 'd1',
    title: 'Question',
    question: 'Question',
    ticket: null,
    options: [{ id: 'a', label: 'A' }],
  } as unknown as CreatorCommand;
  const onDecision = vi.fn();
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[command]}
      targets={[]}
      decisions={[]}
      directCommands={[command]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={onDecision}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Question/ }));
  expect(onDecision).toHaveBeenCalledWith(command, ['g1:d1']);
});

it('opens a text question omitted from the direct feed while keeping other games read-only', () => {
  const command = {
    game_id: 'g1',
    game_title: 'Blobs',
    decision_id: 'd1',
    title: 'Queued question',
    question: 'Queued question',
    ticket: null,
    text_only: true,
    options: [{ id: 'a', label: 'A' }],
  } as unknown as CreatorCommand;
  const onDecision = vi.fn();
  const props = {
    workers: [],
    reviews: [],
    commands: [command],
    targets: [],
    decisions: [],
    directCommands: [],
    sessions: [],
    gameTitles: new Map([['g1', 'Blobs']]),
    error: false,
    incomplete: false,
    onDecision,
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} readOnlyReviewGames={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
  expect(screen.getByRole('button', { name: /^Queued question/ }).closest('.studio-review-row')).toHaveAttribute(
    'data-decision-pending',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Queued question/ }));
  expect(onDecision).toHaveBeenCalledWith(command, ['g1:d1']);
  onDecision.mockClear();
  view.rerender(<NeedsYou {...props} readOnlyReviewGames={['g1']} />);
  expect(screen.getByRole('button', { name: /^Queued question/ }).closest('.studio-review-row')).not.toHaveAttribute(
    'data-decision-pending',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Queued question/ }));
  expect(onDecision).not.toHaveBeenCalled();
});

// Core #2197: Reviews is now Tasks, and the instance owner gets the Executor chat folded to one bar under the list.
// Anyone else sees the list only, with no bar and no placeholder (the thread API answers only the owner).
function tasks(executor?: { last?: string; onOpen(): void }) {
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[{ source: 'core', ticket: '42', title: 'Menu prototype' }]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map()}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onDecision={vi.fn()}
      onQuestions={vi.fn()}
      {...(executor ? { executor } : {})}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tasks, 1 open' }));
  return screen.getByRole('dialog', { name: 'Tasks' });
}

it('folds the owner’s Executor chat to one bar under the tasks that opens it with the newest message', () => {
  const onOpen = vi.fn();
  const list = tasks({ last: 'Done. Its first playable should reach you today.', onOpen });
  expect(within(list).getByRole('heading', { name: 'Tasks' })).toBeVisible();
  const bar = within(list).getByRole('button', { name: 'Open the Executor chat' });
  expect(bar).toHaveTextContent('Executor');
  expect(bar).toHaveTextContent('Done. Its first playable should reach you today.');
  fireEvent.click(bar);
  expect(onOpen).toHaveBeenCalledOnce();
  // Opening the chat keeps the list underneath, so closing the chat returns to it.
  expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
});

it('shows the tasks list without any Executor bar for someone who is not the instance owner', () => {
  const list = tasks();
  expect(within(list).getByRole('button', { name: /Menu prototype/ })).toBeVisible();
  expect(within(list).queryByRole('button', { name: 'Open the Executor chat' })).toBeNull();
  expect(list).not.toHaveTextContent('Executor');
  expect(list).not.toHaveAttribute('data-executor');
});
