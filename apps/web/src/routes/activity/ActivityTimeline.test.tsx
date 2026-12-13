import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { useBuildOrder } from '../../features/worker-builds/useBuildOrder';
import { ActivityTimeline } from './ActivityTimeline';
import { ActivityWorkViews, type ActivityEntry } from './ActivityViews';

vi.mock('../../features/worker-builds/useBuildOrder', () => ({ useBuildOrder: vi.fn() }));

function activityOrder(progress: object = { status: 'unknown' }) {
  const parsed = parseBuildOrder({
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'roads',
    title: 'Roads',
    generated_at: '2026-12-01T00:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
    progress,
    epics: [],
    features: [],
    lanes: [],
    gates: [],
    waves: [{ index: 1, tickets: ['umbrella', 'foundation', 'scheduled'] }],
    critical_path: { status: 'unknown' },
    tickets: [
      { id: 'alias', number: 42, title: 'Unscheduled alias', phase: 1 },
      { id: 'umbrella', number: 42, title: 'Umbrella alias', kind: 'umbrella', phase: 1 },
      { id: 'scheduled', number: 42, title: 'Pave road', phase: 1 },
      { id: 'foundation', number: 41, title: 'Lay foundation', phase: 1 },
    ],
    edges: [{ kind: 'depends_on', from: 'scheduled', to: 'foundation', state: 'blocking' }],
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.document;
}

function showOrder(document: ReturnType<typeof activityOrder>) {
  vi.mocked(useBuildOrder).mockReturnValue({
    feature: 'roads',
    available: ['roads'],
    document,
    loading: false,
    error: false,
    retry: vi.fn(),
  });
}

it('uses the scheduled task alias for the timeline row, dependencies and conversation', () => {
  showOrder(activityOrder());
  const openTicket = vi.fn();
  render(
    <ActivityTimeline
      games={[{ id: 'game', title: 'Game' }]}
      creatorId="owner"
      entries={[]}
      media={new Map()}
      openTicket={openTicket}
      desktop
      selection="game:42"
      onSelection={vi.fn()}
    />,
  );
  const phase = within(screen.getByRole('region', { name: 'Phase 1' }));
  expect(phase.getAllByRole('button')).toHaveLength(2);
  expect(phase.getByRole('button', { name: /Pave road.*waits on Lay foundation/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const details = within(screen.getByRole('complementary', { name: 'Ticket details' }));
  expect(details.getByRole('region', { name: 'After' })).toHaveTextContent('#41 Lay foundation');
  fireEvent.click(details.getByRole('button', { name: 'Open chat' }));
  expect(openTicket).toHaveBeenCalledWith('game', '42', 'Pave road');
});

it('shows the current run in its planned phase and preserves Play for a previous completion', () => {
  showOrder(activityOrder());
  const current: ActivityEntry = {
    key: 'game:42',
    gameId: 'game',
    ticket: '42',
    title: 'Pave road',
    bucket: 'work',
    status: 'Working',
    open: vi.fn(),
  };
  render(
    <MemoryRouter>
      <ActivityTimeline
        games={[{ id: 'game', title: 'Game' }]}
        creatorId="owner"
        entries={[current, { ...current, key: 'game:42:completed', bucket: 'closed', status: 'Done', canPlay: true }]}
        media={new Map()}
        openTicket={vi.fn()}
        desktop={false}
        selection={undefined}
        onSelection={vi.fn()}
      />
    </MemoryRouter>,
  );
  const scheduled = within(screen.getByRole('region', { name: 'Phase 1' }));
  expect(scheduled.getByRole('button', { name: /^Pave road, Working/ })).toBeVisible();
  const history = within(screen.getByRole('region', { name: 'Unscheduled' }));
  expect(history.getByRole('button', { name: /^Pave road, Done/ })).toBeVisible();
  expect(history.getByRole('link', { name: 'Play Pave road' })).toHaveAttribute('href', '/g/game');
});

it.each(['List', 'Timeline'])('falls back to live rows when the %s working count is invalid', (view) => {
  const order = activityOrder({ status: 'known', by_status: { running: { count: 1 } } });
  const entries: ActivityEntry[] = [
    {
      key: 'game:99',
      gameId: 'game',
      ticket: '99',
      title: 'Fix bridge',
      bucket: 'work',
      status: 'Working',
      open: vi.fn(),
    },
  ];
  if (view === 'List') {
    render(<ActivityWorkViews entries={entries} title="Game" board={false} desktop={false} order={order} />);
    expect(screen.getByText('0 of 1 done · 1 working')).toBeInTheDocument();
  } else {
    showOrder(order);
    render(
      <ActivityTimeline
        games={[{ id: 'game', title: 'Game' }]}
        creatorId="owner"
        entries={entries}
        media={new Map()}
        openTicket={vi.fn()}
        desktop={false}
        selection={undefined}
        onSelection={vi.fn()}
      />,
    );
    const summary = screen.getByText('Working', { selector: '.activity-caption' });
    expect(summary.previousElementSibling).toHaveTextContent(/^1$/);
  }
});
