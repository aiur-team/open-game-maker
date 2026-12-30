import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassWorkCard } from '../../components/glass';
import { ActivityWorkViews, type ActivityEntry } from './ActivityViews';

const entry = (ticket: string, title: string, more: Partial<ActivityEntry>): ActivityEntry => ({
  key: `game:${ticket}`,
  gameId: 'game',
  ticket,
  title,
  bucket: 'next',
  status: 'Queued',
  open: vi.fn(),
  ...more,
});

/* ActivityListDesktop.dc.html: the # column holds only the queue place, and a cell with nothing to show stays empty. An
   open task's percent is never empty. */
it('fills the desktop table as the board does', () => {
  render(
    <ActivityWorkViews
      title="Game"
      board={false}
      desktop
      entries={[
        entry('41', 'Forest road', { bucket: 'work', status: 'Working', percent: 55 }),
        entry('44', 'Merchant stall', { queuePosition: 1, estimate: 2 }),
        entry('60', 'Old bridge', { status: 'Status unknown' }),
      ]}
    />,
  );
  const cells = (name: RegExp) =>
    within(screen.getByRole('row', { name }))
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
  expect(cells(/Forest road/)).toEqual(['', '', 'Forest road', 'Working', '', '55%', '']);
  expect(cells(/Merchant stall/)).toEqual(['', 'Q1', 'Merchant stall', 'Queued', '', '0%', '~2 h']);
  expect(cells(/Old bridge/)).toEqual(['', '', 'Old bridge', 'Status unknown', '', 'N/A', '']);
});

/* Kevin on #2598, December 22: "queued and parked at bottom left like working, title in same position. always show
   progress bars and percent. N/A if an error occurred". */
it.each<[status: string, shown: string, more: Partial<ActivityEntry>]>([
  ['Working', '55%', { bucket: 'work', percent: 55 }],
  ['Working', '0%', { bucket: 'work', percent: null }],
  ['Working', 'N/A', { bucket: 'work', percent: null, percentUnread: true }],
  ['Waiting on you', '80%', { bucket: 'you', percent: 80 }],
  ['Waiting on you', '0%', { bucket: 'you', percent: null }],
  ['Queued', '0%', {}],
  ['Parked', '0%', { percent: null }],
  ['Parked', '40%', { percent: 40 }],
  ['Stopped', '50%', { percent: 50 }],
  ['Status unknown', 'N/A', {}],
])('gives a task that is "%s" the card of a working one, with %s', (status, shown, more) => {
  const views = (desktop: boolean, board = false) => (
    <ActivityWorkViews
      title="Game"
      board={board}
      desktop={desktop}
      entries={[entry('41', 'Forest road', { status, ...more })]}
    />
  );
  const bar = (within: Element) => within.querySelector('.ogm-glass-progress')?.getAttribute('aria-valuenow');
  const { rerender } = render(views(false));
  for (const board of [false, true]) {
    rerender(views(board, board));
    const card = screen.getByRole('button', { name: board ? `Forest road, ${status}, ${shown}` : /Forest road/ });
    expect(card).not.toHaveClass('ogm-work-card-compact');
    // ActivityBoard.dc.html: a card has no label where its column already names the state.
    if (board && ['Working', 'Waiting on you'].includes(status)) expect(card).not.toHaveTextContent(status);
    else expect(within(card).getByText(status).parentElement).toHaveClass('ogm-work-card-status-line');
    expect(card.querySelector('.ogm-work-card-percent')).toHaveTextContent(shown);
    expect(bar(card)).toBe(String(more.percent ?? 0));
  }

  rerender(views(true));
  const row = screen.getByRole('row', { name: /Forest road/ });
  expect(within(row).getByText(shown)).toHaveClass('activity-number');
  expect(bar(row)).toBe(String(more.percent ?? 0));
});

/* Activity.dc.html line 334: a finished task has the card of the others; one that was never done has no bar. */
it('gives closed tasks the same card in the list', () => {
  render(
    <ActivityWorkViews
      title="Game"
      board={false}
      desktop={false}
      entries={[
        entry('9', 'Roadside camp', { bucket: 'closed', status: 'Done', percent: 100 }),
        entry('10', 'Old mill', { bucket: 'closed', status: 'Cancelled' }),
      ]}
    />,
  );
  const card = (name: RegExp) => screen.getByRole('button', { name });
  expect(card(/Roadside camp/).querySelector('.ogm-work-card-percent')).toHaveTextContent('100%');
  expect(card(/Roadside camp/).querySelector('.ogm-progress-done')).toHaveAttribute('aria-valuenow', '100');
  expect(card(/Old mill/).querySelector('.ogm-glass-progress')).toBeNull();
  for (const [name, status] of [
    [/Roadside camp/, 'Done'],
    [/Old mill/, 'Cancelled'],
  ] as const)
    expect(within(card(name)).getByText(status).parentElement).toHaveClass('ogm-work-card-status-line');
});

/* The gradient a ticket has had since Activity.dc.html line 320: a new look must not reshuffle them. */
it.each([
  ['8', '8'],
  ['22', '3'],
  ['44', '7'],
  ['52', '0'],
])('gives ticket %s without a still gradient %s', (ticket, gradient) => {
  const { container } = render(<GlassWorkCard title="Ticket" variant="thumbnail" fallbackKey={ticket} />);
  expect(container.querySelector('[data-fallback]')).toHaveAttribute('data-fallback', gradient);
});

/* Tickets 5 and 6 are led by neighbouring colours: the lower one leads with its second, and keeps its own gradient. */
it.each([
  ['list', { board: false, desktop: false }],
  ['desktop table', { board: false, desktop: true }],
  ['board', { board: true, desktop: true }],
])('turns the gradient of a row under one led by a colour like its own, %s', (_, view) => {
  const { container } = render(
    <ActivityWorkViews title="Game" {...view} entries={[entry('5', 'First', {}), entry('6', 'Second', {})]} />,
  );
  const stills = [...container.querySelectorAll<HTMLElement>('[data-fallback]')];
  expect(stills.map(({ dataset }) => [dataset.fallback, dataset.turned])).toEqual([
    ['5', undefined],
    ['6', 'true'],
  ]);
});

// #3934: a report over 30 minutes old stays on screen, muted as the card already mutes a waiting task's number.
it.each([false, true])('mutes an old percent (old: %s)', (old) => {
  render(
    <ActivityWorkViews
      title="Game"
      board={false}
      desktop={false}
      entries={[entry('41', 'Forest road', { bucket: 'work', status: 'Working', percent: 55, old })]}
    />,
  );
  const percent = screen.getByRole('button', { name: /Forest road/ }).querySelector('.ogm-work-card-percent');
  expect(percent).toHaveTextContent('55%');
  expect(percent).toHaveAttribute('data-tone', old ? 'wait' : 'work');
});
