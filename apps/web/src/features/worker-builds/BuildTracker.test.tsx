import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemberJob } from '@ogm/contracts';
import { BuildPanel } from './BuildTracker';
import { rawControls } from '../../test/library-controls';
import { pushUpdate, setUpdateOwner } from '../../lib/notify/slice';

vi.mock('./BuildOrder', () => ({ BuildOrder: () => <div>Build order screen</div> }));
vi.mock('./MissingMedia', () => ({ MissingMedia: ({ path }: { path: string }) => <span>{path}</span> }));
vi.mock('./TicketDetail', () => ({
  TicketDetail: ({
    title,
    ticket,
    gameId,
    onConversation,
  }: {
    title: string;
    ticket: string;
    gameId: string;
    onConversation?(): void;
  }) => (
    <div>
      Detail: {title} {gameId}/{ticket}
      {onConversation && (
        <button type="button" onClick={onConversation}>
          Conversation
        </button>
      )}
    </div>
  ),
}));
const openConversation = vi.hoisted(() => vi.fn());
vi.mock('../build-chat/conversation', () => ({ openConversation }));
vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Conversation: {ticket.title}</div>,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('build tracker', () => {
  it('builds the panel, rows, actions and the completed sheet from the UI library', () => {
    const past = [
      {
        gameId: 'g',
        ticket: '2',
        title: 'Newer',
        outcome: 'Completed',
        closedAt: '2026-02-01',
        url: 'https://github.com/owner/game/issues/2',
      },
    ];
    render(
      <BuildPanel
        id="builds"
        onClose={() => {}}
        past={past}
        workers={[{ ticket: 'g:1', title: 'Forest backdrop', percent: 40, etaSeconds: null }]}
      />,
    );
    const panel = screen.getByRole('region', { name: 'Activity' });
    expect(panel).toHaveClass('ogm-glass-pane');
    expect(screen.getByRole('button', { name: 'Close activity' })).toHaveClass('ogm-glass-orb');
    const row = screen.getByRole('button', { name: 'Forest backdrop' });
    expect(row).toHaveClass('ogm-glass-row');
    fireEvent.click(row);
    expect(screen.getByRole('button', { name: 'Details' })).toHaveClass('ogm-glass-button');
    expect(screen.getByRole('button', { name: 'Completed' })).toHaveClass('ogm-glass-row');
    /* The build bar is left in place: the library bar has no unknown-progress state or label inside it. */
    expect(rawControls(panel, ['.worker-tracker-bar'])).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
    const dialog = screen.getByRole('dialog', { name: 'Completed' });
    expect(dialog).toHaveClass('ogm-glass-sheet', 'ogm-dialog');
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-orb');
    expect(within(dialog).getByRole('button', { name: 'Newer · Completed' })).toHaveClass('ogm-glass-row');
    expect(rawControls(dialog)).toEqual([]);
  });
  it('opens the build order for a selected game', () => {
    render(<BuildPanel id="builds" gameId="game" workers={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Build order' }));
    expect(screen.getByText('Build order screen')).toBeVisible();
  });
  // #3434: an Open ticket reads Queued, not In progress; blocked and held ride beside the state, not instead of it.
  it('labels a queued ticket Queued and shows blocked or held beside its state', () => {
    render(
      <BuildPanel
        id="builds"
        workers={[
          { ticket: '1', title: 'Forest backdrop', percent: null, etaSeconds: null, state: 'queued', held: true },
          { ticket: '2', title: 'Boss attack', percent: null, etaSeconds: null, state: 'in-progress', blocked: true },
        ]}
      />,
    );
    expect(screen.getByText('Queued · Held')).toBeVisible();
    expect(screen.getByText('In progress · Blocked')).toBeVisible();
  });
  it('lists live progress without guessing an ETA and shows waiting states instead of a full bar', () => {
    render(
      <BuildPanel
        id="builds"
        workers={[
          { ticket: '1', title: 'Forest backdrop', percent: 40, etaSeconds: null, phase: 'work' },
          { ticket: '2', title: 'Boss attack', percent: 100, etaSeconds: null, state: 'ci-wait' },
        ]}
      />,
    );
    expect(screen.getByText('Forest backdrop')).toBeVisible();
    expect(screen.getByText('40%')).toBeVisible();
    expect(screen.getByText('Waiting for checks')).toBeVisible();
    expect(screen.queryByText('100%')).toBeNull();
    expect(screen.queryByText(/left/)).toBeNull();
    const rows = within(screen.getByRole('region', { name: 'Activity' })).getAllByRole('listitem');
    for (const file of readdirSync('src/features/worker-builds').filter(
      (name) => /\.tsx?$/.test(name) && !name.includes('.test.'),
    )) {
      expect(readFileSync(join('src/features/worker-builds', file), 'utf8')).not.toMatch(
        /\b(?:demo|fixture)[a-z0-9_]*/i,
      );
    }
    expect(rows.map((row) => row.querySelector('strong')?.textContent).filter(Boolean)).toEqual([
      'Forest backdrop',
      'Boss attack',
    ]);
  });
  it('opens the completed list', () => {
    const past = [
      {
        gameId: 'g',
        ticket: '2',
        title: 'Newer',
        outcome: 'Completed',
        closedAt: '2026-02-01',
        url: 'https://github.com/owner/game/issues/2',
      },
      {
        gameId: 'g',
        ticket: '1',
        title: 'Older',
        outcome: 'Cancelled',
        closedAt: '2026-01-01',
        url: 'https://github.com/owner/game/issues/1',
      },
    ];
    render(<BuildPanel id="builds" workers={[]} past={past} />);
    fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
    const dialog = screen.getByRole('dialog', { name: 'Completed' });
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Newer · Completed', 'Older · Cancelled']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Newer · Completed' }));
    expect(screen.getByText('Detail: Newer g/2')).toBeVisible();
  });
  // From a detail, Conversation goes to the job's build chat when a job filed the ticket, else to the ticket's own
  // creator-visible discussion: an Executor-filed running ticket has no job but must still open a chat (#1110).
  it('hands a detail over to the right conversation', () => {
    const past = {
      gameId: 'g',
      ticket: '7',
      title: 'Closed',
      outcome: 'Completed',
      closedAt: '2026-02-01',
      url: 'https://github.com/owner/game/issues/7',
    };
    const job = { id: 'j_1', gameId: 'g', aiurIssueNumber: 7 } as unknown as MemberJob;
    const openPast = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Completed' }));
      fireEvent.click(screen.getByRole('button', { name: 'Closed · Completed' }));
      fireEvent.click(screen.getByRole('button', { name: 'Conversation' }));
    };
    render(<BuildPanel id="builds" workers={[]} past={[past]} jobs={[job]} />);
    openPast();
    expect(openConversation).toHaveBeenCalledWith('j_1');
    cleanup();
    render(<BuildPanel id="builds" workers={[]} past={[past]} />);
    openPast();
    expect(screen.getByText('Conversation: Closed')).toBeVisible();
    cleanup();
    render(<BuildPanel id="builds" workers={[{ ticket: 'g:12', title: 'Running', percent: 5, etaSeconds: null }]} />);
    fireEvent.click(screen.getByRole('button', { name: /Running/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Detail: Running g/12')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Conversation' }));
    expect(screen.getByText('Conversation: Running')).toBeVisible();
  });

  it('opens progress for a worker without a game identifier', () => {
    render(<BuildPanel id="builds" workers={[{ ticket: '12', title: 'Orphan', percent: 5, etaSeconds: null }]} />);
    fireEvent.click(screen.getByRole('button', { name: /Orphan/ }));
    expect(screen.getByText('5% complete')).toBeVisible();
  });

  // A running build opens the same detail as a finished one (#873); its row carries the game it belongs to.
  it('opens a running build’s detail from its row', () => {
    render(
      <BuildPanel
        id="builds"
        workers={[{ ticket: 'g_1:12', title: 'Forest backdrop', percent: 40, etaSeconds: null }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Forest backdrop/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Detail: Forest backdrop g_1/12')).toBeVisible();
  });
});

it('shows the store link, description and private screenshot in the existing updates panel', () => {
  setUpdateOwner('asset-owner');
  pushUpdate('New version: KayKit — 7 → 8', undefined, {
    noticeId: 'n_example',
    text: 'New models',
    storeUrl: 'https://example.test/product',
  });
  render(<BuildPanel id="builds" workers={[]} creatorId="asset-owner" />);
  expect(screen.getByText('New models')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View update' })).toHaveAttribute('href', 'https://example.test/product');
  expect(screen.getByRole('img', { name: 'Store page' })).toHaveAttribute(
    'src',
    '/api/v1/asset-updates/n_example/screenshot',
  );
  setUpdateOwner(undefined);
});
