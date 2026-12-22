import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CreatorCommand } from '@ogm/contracts/browser';

import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { EditMenu } from './EditMenu';
import type { ReviewCard } from './model';
import { rawControls } from './raw-controls.testing';

vi.mock('../worker-builds/useWorkers', () => ({
  useWorkers: () => ({ workers: [], loading: false, error: false }),
}));
vi.mock('../build-chat/jobs', () => ({ useMyJobs: () => ({ jobs: [] }) }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u1' } } }) }));
vi.mock('../worker-builds/ReviewInbox', () => ({
  ReviewInbox: ({ initialReview, onClose }: { initialReview?: WorkerReview; onClose(): void }) => (
    <div role="dialog" aria-label="Review inbox">
      {initialReview?.kind === 'round' ? initialReview.round.id : 'none'}
      <button type="button" onClick={onClose}>
        Close inbox
      </button>
    </div>
  ),
}));
afterEach(() => {
  cleanup();
});

const review: WorkerReview = {
  kind: 'round',
  gameId: 'g1',
  round: { id: 'round-16', ticket: '16', question: 'Orbs?', media: [] },
};
const card: ReviewCard = { key: 'g1:round:round-16', title: 'UI kit', sub: '#16', review };
function renderMenu(props: Partial<Parameters<typeof EditMenu>[0]> = {}) {
  const onClose = vi.fn();
  const ask = vi.fn();
  const base: Parameters<typeof EditMenu>[0] = {
    open: true,
    onClose,
    cards: [card],
    sessions: [],
    inbox: { workers: [], reviews: [review], commands: [], targets: [], error: false, incomplete: false },
    gamePath: '/g/g1',
    admin: false,
    signedIn: true,
    signingOut: false,
    actions: [{ id: 'ask-change', label: 'Ask for a change', icon: 'speak', onSelect: ask }],
    decisions: [],
    onQuestions: vi.fn(),
    onDecision: vi.fn(),
    onSignOut: vi.fn(),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (next: Partial<Parameters<typeof EditMenu>[0]>) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EditMenu {...base} {...props} {...next} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view({}));
  return { onClose, ask, rerender: (next: Partial<Parameters<typeof EditMenu>[0]>) => rerender(view(next)) };
}

describe('edit menu (#1326)', () => {
  // Ticket 2155: reviews waiting on the creator come first, then the game's tools; everything else sits behind More.
  it('lists ready reviews above the game tools, with the rest behind More', () => {
    renderMenu();
    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    const reviews = within(dialog).getByRole('region', { name: 'Review' });
    const tile = within(dialog).getByRole('button', { name: 'Activity' });
    expect(reviews.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).queryByRole('link', { name: 'Settings' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'More' }));
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });

  it('closes when the scrim is tapped', () => {
    const { onClose } = renderMenu();
    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Menu' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps keyboard focus inside the open menu', () => {
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
    try {
      renderMenu();
      const close = screen.getByRole('button', { name: 'Close menu' });
      close.focus();
      fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).not.toBe(close);
      expect(screen.getByRole('dialog', { name: 'Menu' })).toContainElement(document.activeElement as HTMLElement);
    } finally {
      rects.mockRestore();
    }
  });

  it('uses the game-provided play action', () => {
    const onPlay = vi.fn();
    const { onClose } = renderMenu({ actions: [{ id: 'play', label: 'Play', icon: 'play', onSelect: onPlay }] });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onPlay).toHaveBeenCalledOnce();
  });

  it('names the leave action Leave game while a game is played, so the creator menu offers it as the player menu does', () => {
    const onLeave = vi.fn();
    const { onClose } = renderMenu({
      actions: [{ id: 'games', label: 'Leave game', icon: 'signOut', onSelect: onLeave }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
    expect(onClose).toHaveBeenCalled();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('uses the game-provided leave action for Leave', () => {
    const onLeave = vi.fn();
    const { onClose } = renderMenu({ actions: [{ id: 'games', label: 'Games', icon: 'games', onSelect: onLeave }] });
    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('opens the in-app review for a card', () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /UI kit/ }));
    expect(screen.getByRole('dialog', { name: 'Review inbox' })).toHaveTextContent('round-16');
  });

  it('opens Versions in place and comes back to the menu', () => {
    const { onClose } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Versions' }));
    expect(screen.getByRole('heading', { name: 'Versions' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^Other versions/ }));
    expect(screen.getByRole('link', { name: /^Manage versions/ })).toHaveAttribute('href', '/g/g1/versions');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Versions' })).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  // Focus left on a hidden tile falls to the document, where Escape closes the whole menu instead of the page.
  it('moves focus with the page so Escape steps back one level', () => {
    const { onClose } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Versions' }));
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers Ask for a change when nothing is in progress', () => {
    const { onClose, ask } = renderMenu({ cards: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Ask for a change' }));
    expect(onClose).toHaveBeenCalled();
    expect(ask).toHaveBeenCalled();
  });

  it('keeps Sign out behind More', () => {
    renderMenu();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  it('links creators to this game’s activity from the Activity tool', () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByRole('link', { name: 'All activity' })).toHaveAttribute('href', '/all/activity?game=g1');
  });

  // The editor menu replaced the tray's Decisions and Ask circles: an agent's open question and the Executor thread
  // must stay reachable from the editor, or a build that waits on the creator stalls with no way to answer it.
  it("lists the game's open decisions with the reviews and opens one", () => {
    const decision = {
      decision_id: 'd-7',
      title: 'Which torch?',
      summary: 'Torch colour',
      ticket: '969',
      options: [{}, {}],
    } as unknown as CreatorCommand;
    const onDecision = vi.fn();
    renderMenu({ decisions: [decision], onDecision });
    const reviewRegion = screen.getByRole('region', { name: 'Review' });
    expect(reviewRegion).toHaveTextContent('Needs you2');
    fireEvent.click(within(reviewRegion).getByRole('button', { name: /Torch colour/ }));
    expect(onDecision).toHaveBeenCalledWith(decision);
  });

  it('offers Ask behind More only when the creator has an Executor thread', () => {
    const onAsk = vi.fn();
    const { onClose } = renderMenu({ onAsk });
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(onClose).toHaveBeenCalled();
    expect(onAsk).toHaveBeenCalled();
    cleanup();
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
  });

  it('drops an open review when the menu closes, so it does not float over the game or come back on reopen', () => {
    const { rerender } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /UI kit/ }));
    expect(screen.getByRole('dialog', { name: 'Review inbox' })).toBeInTheDocument();
    rerender({ open: false });
    expect(screen.queryByRole('dialog', { name: 'Review inbox' })).toBeNull();
    rerender({ open: true });
    expect(screen.queryByRole('dialog', { name: 'Review inbox' })).toBeNull();
  });

  it('resumes from the header and stays mounted while closed', () => {
    const { onClose } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(onClose).toHaveBeenCalled();
    cleanup();
    renderMenu({ open: false });
    expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
    expect(document.querySelector('.mf-more')).not.toBeNull();
  });
});

// Core #2423: the panel, its buttons, orbs, rows, tiles, sound and settings are all library components.
it('builds every control from the UI library', () => {
  renderMenu({
    actions: [
      { id: 'play', label: 'Play', icon: 'play', onSelect: vi.fn() },
      { id: 'grid', label: 'Grid', icon: 'grid', checked: true, onSelect: vi.fn() },
      { id: 'export', label: 'Export', icon: 'download', onSelect: vi.fn() },
    ],
    sound: { volume: 0.5, muted: false, onVolume: vi.fn(), onMute: vi.fn() },
  });
  const dialog = screen.getByRole('dialog', { name: 'Menu' });
  expect(dialog.querySelector('[data-studio-menu-boundary]') ?? dialog).toHaveClass('ogm-glass-sheet');
  const play = screen.getByRole('button', { name: 'Play' });
  expect(play).toHaveClass('ogm-glass-button', 'ogm-tone-go');
  expect(play).toHaveTextContent(/^Play$/); /* #3406: the wide pill has room for the word */
  expect(screen.getByRole('button', { name: 'Close menu' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: /UI kit/ })).toHaveClass('ogm-glass-menu-item');
  fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
  expect(screen.getByRole('slider', { name: 'Volume' })).toHaveClass('ogm-glass-slider');
  expect(screen.getByRole('button', { name: 'Mute' })).toHaveClass('ogm-glass-button');
  expect(rawControls(dialog)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('switch', { name: 'Grid' })).toHaveClass('ogm-glass-switch');
  expect(rawControls(dialog)).toEqual([]);
});

it('renders a persistent editor setting as a switch', () => {
  const onSelect = vi.fn();
  const { onClose } = renderMenu({
    actions: [{ id: 'demo', label: 'Demo', icon: 'settings', checked: false, onSelect }],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const toggle = screen.getByRole('switch', { name: 'Demo' });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

// Kevin, 2026-12-22: "remove catalogue, reousrces, combine invite + share on same row"; "make sign out always last".
it('puts Share beside Invite in More, then the account with Sign out last', () => {
  const onShare = vi.fn();
  const { onClose } = renderMenu({
    admin: true,
    onAsk: vi.fn(),
    actions: [
      { id: 'snapshot', label: 'Share this moment', icon: 'send', onSelect: onShare },
      { id: 'export', label: 'Export', icon: 'download', onSelect: vi.fn() },
    ],
    utility: <button type="button">Invite</button>,
  });
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  const more = document.querySelector<HTMLElement>('.mf-more')!;
  expect(
    [...more.querySelectorAll('button, a')].map((row) => row.getAttribute('aria-label') ?? row.textContent),
  ).toEqual(['Share this moment', 'Invite', 'Export', 'Ask', 'Settings', 'Admin', 'Sign out']);
  const share = within(more).getByRole('button', { name: 'Share this moment' });
  expect(share).toHaveTextContent(/^Share$/); /* The words fit half a row; the name says what it shares. */
  expect(share.parentElement).toContainElement(within(more).getByRole('button', { name: 'Invite' }));
  fireEvent.click(share);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onShare).toHaveBeenCalledOnce();
});
