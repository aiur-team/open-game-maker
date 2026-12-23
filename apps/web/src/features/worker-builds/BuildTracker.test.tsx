import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuildPanel } from './BuildTracker';
import { rawControls } from '../../test/library-controls';
import { pushUpdate, setUpdateOwner } from '../../lib/notify/slice';
import { useWindowMenu } from './window-menu';

vi.mock('./BuildOrder', () => ({ BuildOrder: () => <div>Build order screen</div> }));
vi.mock('./MissingMedia', () => ({ MissingMedia: ({ path }: { path: string }) => <span>{path}</span> }));
vi.mock('./TicketConversation', () => ({
  TicketConversation: ({
    ticket,
    initialTab,
  }: {
    ticket: { gameId: string; ticket: string; title: string };
    initialTab?: string;
  }) => {
    // Like the real one, a window keeps the task it opened with.
    const [task] = useState(ticket);
    return (
      <div>
        Task window: {task.title} {task.gameId}/{task.ticket} on {initialTab}
      </div>
    );
  },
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
    expect(screen.getByText('Task window: Newer g/2 on ticket')).toBeVisible();
  });
  it('opens progress for a worker without a game identifier', () => {
    render(<BuildPanel id="builds" workers={[{ ticket: '12', title: 'Orphan', percent: 5, etaSeconds: null }]} />);
    fireEvent.click(screen.getByRole('button', { name: /Orphan/ }));
    expect(screen.getByText('5% complete')).toBeVisible();
  });

  // A running build opens the same task window as a finished one (#873); its row carries the game it belongs to.
  it('opens a running build’s task from its row', () => {
    render(
      <BuildPanel
        id="builds"
        workers={[
          { ticket: 'g_1:12', title: 'Forest backdrop', percent: 40, etaSeconds: null },
          { ticket: 'g_1:13', title: 'Goblin cellar', percent: 10, etaSeconds: null },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Forest backdrop/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Task window: Forest backdrop g_1/12 on ticket')).toBeVisible();

    // The menu around the list can stand over that window, and the next task takes its place.
    const leave = vi.fn();
    useWindowMenu.setState({ over: { leave } });
    fireEvent.click(screen.getByRole('button', { name: /Goblin cellar/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(leave).toHaveBeenCalledOnce();
    expect(screen.getByText('Task window: Goblin cellar g_1/13 on ticket')).toBeVisible();
    expect(screen.queryByText(/Forest backdrop g_1/)).toBeNull();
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
