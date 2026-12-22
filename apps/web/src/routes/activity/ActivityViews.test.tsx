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

/* ActivityListDesktop.dc.html: the # column holds only the queue place, a queued ticket's bar reads 0%, and a cell with
   nothing to show stays empty. */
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
  expect(cells(/Old bridge/)).toEqual(['', '', 'Old bridge', 'Status unknown', '', '', '']);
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

/* Tickets 5 and 8 are led by the same colour: the lower one leads with its second, and keeps its own gradient. */
it.each([
  ['list', { board: false, desktop: false }],
  ['desktop table', { board: false, desktop: true }],
  ['board', { board: true, desktop: true }],
])('turns the gradient of a row under one led by the same colour, %s', (_, view) => {
  const { container } = render(
    <ActivityWorkViews title="Game" {...view} entries={[entry('5', 'First', {}), entry('8', 'Second', {})]} />,
  );
  const stills = [...container.querySelectorAll<HTMLElement>('[data-fallback]')];
  expect(stills.map(({ dataset }) => [dataset.fallback, dataset.turned])).toEqual([
    ['5', undefined],
    ['8', 'true'],
  ]);
});
