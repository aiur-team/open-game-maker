import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { activityTicketModal } from './ActivityTicketModal';
import type { ActivityEntry } from './ActivityViews';

const api = vi.hoisted(() => vi.fn(async () => ({ pr: { number: 2168, url: 'https://github.example/pull/2168' } })));
vi.mock('../../lib/api/client', () => ({ api }));
vi.mock('../../features/worker-builds/TicketWorkflow', () => ({
  TicketWorkflow: ({ gameId, ticket, creatorId }: { gameId: string; ticket: string; creatorId?: string }) => (
    <section aria-label="Ticket timeline">{`${gameId}:${ticket}:${creatorId}`}</section>
  ),
}));

function roadOrder() {
  const parsed = parseBuildOrder({
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'roads',
    title: 'Roads',
    generated_at: '2026-12-01T00:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
    progress: { status: 'unknown' },
    epics: [],
    features: [],
    lanes: [],
    gates: [],
    waves: [
      { index: 1, tickets: ['camp'] },
      { index: 2, tickets: ['road'] },
      { index: 3, tickets: ['stall'] },
    ],
    critical_path: { status: 'unknown' },
    tickets: [
      { id: 'camp', number: 9, title: 'Roadside camp', status: 'done' },
      { id: 'road', number: 41, title: 'Forest road', status: 'running' },
      { id: 'stall', number: 44, title: 'Merchant stall', status: 'queued' },
    ],
    edges: [
      { kind: 'depends_on', from: 'road', to: 'camp', state: 'cleared' },
      { kind: 'depends_on', from: 'stall', to: 'road', state: 'blocking' },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.document;
}

const road: ActivityEntry = {
  key: 'game:41',
  gameId: 'game',
  ticket: '41',
  title: 'Forest road',
  bucket: 'work',
  status: 'Working',
  percent: 55,
  estimate: 4,
  issueUrl: 'https://github.example/issues/41',
  open: vi.fn(),
};

const show = (modal: NonNullable<ReturnType<typeof activityTicketModal>>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <div role="dialog" aria-labelledby="ticket-title">
          {modal('ticket-title')}
        </div>
      </MemoryRouter>
    </QueryClientProvider>,
  );

/* Activity.dc.html lines 260-276: the header carries the number, title, state, progress, wave and estimate with icon
   actions; the side column lists what the ticket waits on and what it unblocks. */
it('shows the ticket header and its build-order neighbours', async () => {
  const onClose = vi.fn();
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  try {
    const modal = activityTicketModal(
      { gameId: 'game', ticket: '41', title: 'Forest road' },
      [road],
      roadOrder(),
      onClose,
      'owner',
    )!;
    show(modal);
    const dialog = screen.getByRole('dialog', { name: '#41Forest road' });
    const header = within(dialog).getByRole('banner');
    expect(within(header).getByText('Working')).toBeInTheDocument();
    expect(within(header).getByText('55%')).toBeInTheDocument();
    expect(within(header).getByText('Wave 2')).toBeInTheDocument();
    expect(within(header).getByText('~4 h')).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Open the issue' })).toHaveAttribute(
      'href',
      'https://github.example/issues/41',
    );
    const pullRequest = await within(header).findByRole('link', { name: 'Pull request 2168' });
    expect(pullRequest).toHaveAttribute('href', 'https://github.example/pull/2168');
    expect(pullRequest).toHaveTextContent('#2168');
    expect(api).toHaveBeenCalledWith('/games/game/tickets/41/detail?activity=1');
    fireEvent.click(within(header).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/all/activity?ticket=game%2341`);
    expect(await within(header).findByRole('status')).toHaveTextContent('Link copied');
    fireEvent.click(within(header).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();

    const side = within(dialog).getByRole('complementary', { name: 'Ticket progress' });
    expect(within(side).getByRole('progressbar', { name: 'Forest road progress' })).toBeInTheDocument();
    expect(within(side).getByRole('region', { name: 'Ticket timeline' })).toHaveTextContent('game:41:owner');
    expect(within(side).getByRole('region', { name: 'Waits on' })).toHaveTextContent('Roadside camp');
    expect(within(side).getByRole('region', { name: 'Unblocks' })).toHaveTextContent('Merchant stall');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the core ticket chat as it is', () => {
  expect(activityTicketModal({ source: 'core', ticket: '7', title: 'Core' }, [], undefined, vi.fn())).toBeUndefined();
});
