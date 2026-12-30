import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { NeedsYou } from './NeedsYou';
import { rawControls } from './raw-controls.testing';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  expect(screen.getByRole('button', { name: /^Does this work\?/ })).toHaveTextContent('3h');
});

it('keeps requests and past verdicts scoped to this conversation', () => {
  const review = (gameId: string, ticket: string, question: string) => ({
    kind: 'round' as const,
    gameId,
    round: { id: `${gameId}-${ticket}`, ticket, question, media: [] },
  });
  render(
    <NeedsYou
      workers={[{ ticket: 'g1:1', title: 'Road construction', percent: 40, etaSeconds: null }]}
      reviews={[review('g1', '1', 'Forest road'), review('g1', '2', 'Knight'), review('g2', '1', 'Dungeon')]}
      commands={[]}
      targets={[]}
      decisions={[
        {
          game_id: 'g1',
          game_title: 'Helm',
          decision_id: 'road-detail',
          command_id: 'road-detail',
          version: 1,
          job_id: null,
          ticket: '1',
          title: 'Road detail',
          question: 'How wide?',
          blocking: false,
          text_only: true,
          options: [{ id: 'a', label: 'Wide' }],
        } as CreatorCommand,
      ]}
      directCommands={[]}
      sessions={[]}
      scopeContext={{ gameId: 'g1', ticket: '1', title: 'Road' }}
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 4 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).queryByRole('group', { name: 'Tasks scope' })).toBeNull();
  expect(within(list).getByRole('button', { name: /^Forest road/ })).toBeVisible();
  expect(within(within(list).getByRole('button', { name: /^Road construction/ })).getByText('2')).toBeVisible();
  expect(within(list).queryByRole('button', { name: /^Knight/ })).toBeNull();
  // Kevin 2026-12-22: only what is active stays open; finished requests wait behind "Past Requests".
  expect(within(list).queryByText('Picked Golden path')).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: 'Past Requests 1' }));
  const past = within(list).getByRole('group', { name: 'Past Requests' });
  expect(past).toHaveTextContent('Approved');
  expect(within(past).getByText('Picked Golden path')).toHaveClass('pill', 'done');
  expect(within(list).queryByRole('button', { name: /Dungeon/ })).toBeNull();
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
      onQuestions={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: /Requests, 1 open/ })).toHaveClass('ogm-glass-menu-item');
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  expect(screen.getByRole('button', { name: /Quick voice chat.*questions/ })).toHaveTextContent('1h');
  // The Tasks screen's controls are the GlassTasks library parts, ported from the AppTaskScopes board's markup.
  expect(screen.getByRole('button', { name: 'Back to menu' })).toHaveClass('orb');
  expect(screen.getByRole('button', { name: 'Dismiss: Quick voice chat' })).toHaveClass('task-dismiss');
  expect(
    rawControls(document.body, ['.task-open', '.task-dismiss', '.top .orb', '.scope button', '.task-toast button']),
  ).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Quick voice chat' }));
  expect(screen.queryByRole('button', { name: /Quick voice chat.*questions/ })).toBeNull();
  const undo = await screen.findByRole('button', { name: 'Undo' });
  expect(undo.closest('[role="status"]')).toHaveClass('task-toast');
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
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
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

it('opens grouped reviews from the counted menu entry', async () => {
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(list.parentElement).toBe(document.body);
  expect(list).toHaveAttribute('data-studio-menu-boundary');
  expect(list).toHaveAttribute('data-gm-overlay-allowed');
  expect(within(list).getByRole('button', { name: 'Back to menu' })).toHaveFocus();
  fireEvent.keyDown(within(list).getByRole('button', { name: 'Back to menu' }), { key: 'Tab', shiftKey: true });
  expect(within(list).getByRole('button', { name: /Menu prototype/ })).toHaveFocus();
  expect(within(list).getByRole('heading', { name: 'Blobs' })).toBeVisible();
  expect(within(list).getByRole('region', { name: 'Requests' })).toHaveTextContent('4 questions');
  fireEvent.click(within(list).getByRole('button', { name: /Menu prototype/ }));
  expect(screen.getByText('Opened Menu prototype')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close detail' }));
  await waitFor(() => expect(within(list).getByRole('button', { name: /Menu prototype/ })).toHaveFocus());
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
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} targets={[{ source: 'core', ticket: '42', title: 'Menu prototype' }]} />);
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /Menu prototype/ }));
  view.rerender(<NeedsYou {...props} targets={[]} />);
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Voice choices/ }));
  expect(screen.getByText('Opened Voice choices')).toBeVisible();
});

it('opens ordinary creator questions using the shared review inset', () => {
  const command = {
    game_id: 'g1',
    game_title: 'Blobs',
    decision_id: 'd1',
    title: 'Question',
    question: 'Question',
    ticket: null,
    options: [{ id: 'a', label: 'A' }],
  } as unknown as CreatorCommand;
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Question/ }));
  expect(screen.getByText('Opened Question')).toBeVisible();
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
    onQuestions: vi.fn(),
  };
  const view = render(<NeedsYou {...props} readOnlyReviewGames={[]} />);
  fireEvent.click(screen.getByRole('button', { name: /Requests, 1 open/ }));
  expect(screen.getByRole('button', { name: /^Queued question/ }).closest('.task-card')).toHaveAttribute(
    'data-decision-pending',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Queued question/ }));
  expect(screen.getByText('Opened Queued question')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close detail' }));
  view.rerender(<NeedsYou {...props} readOnlyReviewGames={['g1']} />);
  expect(screen.getByRole('button', { name: /^Queued question/ }).closest('.task-card')).not.toHaveAttribute(
    'data-decision-pending',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Queued question/ }));
});

// #3365 (Kevin 2026-12-20): Tasks shows the list only; the Executor chat is no longer folded under it.
it('shows the tasks list without any Executor bar', () => {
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
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Requests, 1 open' }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByRole('button', { name: /Menu prototype/ })).toBeVisible();
  expect(within(list).queryByRole('button', { name: 'Open the Executor chat' })).toBeNull();
  expect(list).not.toHaveTextContent('Executor');
});

it('walks a controller down the Requests rows past each Dismiss, and A opens the row', async () => {
  const { api } = await import('../../lib/api/client');
  const { installControllerFocus } = await import('../../lib/input/controller-focus');
  const postedAt = new Date().toISOString();
  const round = (id: string, question: string) => ({
    kind: 'round' as const,
    gameId: 'g1',
    round: { id, ticket: id, question, postedAt, media: [] },
  });
  render(
    <NeedsYou
      workers={[]}
      reviews={[round('r1', 'First?'), round('r2', 'Second?')]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Requests, 2 open/ }));
  const place = (element: HTMLElement, x: number, y: number, width: number, height: number) => {
    const rect = { x, y, left: x, top: y, right: x + width, bottom: y + height, width, height, toJSON() {} };
    element.getBoundingClientRect = () => rect;
    element.getClientRects = () => [rect] as unknown as DOMRectList;
  };
  const first = screen.getByRole('button', { name: /^First\?/ });
  const second = screen.getByRole('button', { name: /^Second\?/ });
  // Each Dismiss sits at its row's lower right end, nearer below the first row than the next row is.
  place(first, 0, 100, 300, 60);
  place(screen.getByRole('button', { name: /Dismiss: First/ }), 250, 140, 40, 30);
  place(second, 0, 200, 300, 60);
  place(screen.getByRole('button', { name: /Dismiss: Second/ }), 250, 240, 40, 30);
  const dispose = installControllerFocus();
  vi.mocked(api).mockClear();
  first.focus();

  fireEvent.keyDown(first, { key: 'ArrowDown' });
  expect(second).toHaveFocus();
  fireEvent.click(document.activeElement!); // A
  fireEvent.keyDown(first, { key: 'ArrowRight' });

  expect(vi.mocked(api).mock.calls.some(([path]) => String(path).includes('/dismiss'))).toBe(false);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  dispose();
});
