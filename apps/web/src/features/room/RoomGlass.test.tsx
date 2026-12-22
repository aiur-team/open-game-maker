import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { Membership } from '@ogm/contracts';

import { InviteButton } from './InviteButton';
import { MembersPopover } from './MembersPopover';
import { PhaseScreens } from './PhaseScreens';
import { RoomBadge } from './RoomBadge';
import { RoomEntry } from './RoomEntry';
import { WatcherOverlay } from './WatcherOverlay';

afterEach(() => cleanup());

// Core #2423: every room control comes from the UI library, so a glass look change reaches it.
const LIBRARY_BUTTON = '.ogm-glass-button, .ogm-glass-orb, .ogm-glass-menu-item, .ogm-glass-segmented > button';

function expectOnlyLibraryButtons(root: HTMLElement) {
  const buttons = [...root.querySelectorAll('button')];
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) expect(button.matches(LIBRARY_BUTTON)).toBe(true);
}

const members: Record<string, Membership> = {
  owner: { userId: 'owner', name: 'Kim', role: 'owner', playerIndex: 0, connected: true, sessions: ['s'] },
  guest: { userId: 'guest', name: 'Sam', role: 'player', playerIndex: 1, connected: true, sessions: ['t'] },
};

it('draws the invite as a menu row with an icon, not a text glyph', () => {
  const { container } = render(<InviteButton branchId="main" buildId="build" gameId="game" />);
  const invite = screen.getByRole('button', { name: 'Invite' });
  expect(invite).toHaveClass('ogm-glass-menu-item');
  expect(invite).toHaveTextContent(/^Invite$/);
  expect(invite.querySelector('.mf-tint .icon svg')).not.toBeNull();
  expectOnlyLibraryButtons(container);
});

it('opens the member list as a glass sheet from its menu row', () => {
  const { container } = render(<RoomBadge members={members} onEnd={vi.fn()} onKick={vi.fn()} owner />);
  const badge = screen.getByRole('button', { name: '2 room members' });
  expect(badge).toHaveClass('ogm-glass-menu-item');
  expect(badge).toHaveTextContent('2 in this room');
  fireEvent.click(badge);
  expect(screen.getByRole('dialog', { name: 'Room members' })).toHaveClass('ogm-glass-sheet');
  expect(screen.getByRole('button', { name: 'Kick Sam' })).toHaveClass('ogm-glass-button', 'ogm-size-sm');
  expect(screen.getByRole('button', { name: 'End room' })).toHaveClass('ogm-glass-button', 'ogm-block');
  expectOnlyLibraryButtons(container);
});

it('puts the members popover on GlassSheet', () => {
  render(<MembersPopover members={members} onEnd={vi.fn()} onKick={vi.fn()} owner />);
  expect(screen.getByRole('dialog')).toHaveClass('ogm-glass-pane', 'ogm-strong', 'members-popover');
});

it('shows phase and join cards as glass panes with one go button', () => {
  const phase = render(
    <PhaseScreens ended="host-left" now={() => 10_000} onLeave={vi.fn()} ownerName="Kim" phase="ended" phaseAt={1} />,
  );
  expect(phase.container.querySelector('.room-phase-card')).toHaveClass('ogm-glass-pane', 'ogm-strong');
  // The primary tap size (64px) holds: lg is the 68px pill.
  expect(screen.getByRole('button', { name: 'Leave' })).toHaveClass('ogm-glass-button', 'ogm-tone-go', 'ogm-size-lg');
  expectOnlyLibraryButtons(phase.container);
  cleanup();

  const entry = render(
    <RoomEntry gameTitle="Cellar" onLeave={vi.fn()} rejection={{ code: 'ROOM_FULL', max: 4 }} status="rejected" />,
  );
  expect(entry.container.querySelector('.room-phase-card')).toHaveClass('ogm-glass-pane', 'ogm-strong');
  expect(screen.getByRole('button', { name: 'Back to games' })).toHaveClass(
    'ogm-glass-button',
    'ogm-tone-go',
    'ogm-size-lg',
  );
  expectOnlyLibraryButtons(entry.container);
});

it('switches the watcher camera with GlassSegmented', () => {
  const { container } = render(
    <WatcherOverlay
      branchName="main"
      camera="free"
      onCamera={vi.fn()}
      presence={{ selection: [], privateMode: false }}
    />,
  );
  const group = screen.getByRole('group', { name: 'Camera' });
  expect(group).toHaveClass('ogm-glass-segmented');
  expect(screen.getByRole('button', { name: 'Free' })).toHaveAttribute('aria-pressed', 'true');
  expectOnlyLibraryButtons(container);
});
