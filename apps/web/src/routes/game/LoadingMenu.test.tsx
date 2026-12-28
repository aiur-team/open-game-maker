import { useMemo } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenu, useGameMenuControls } from '../../app/GameMenu';
import { StudioMenu } from '../../app/StudioMenu';
import type { RoomSessionSnapshot } from '../../features/room/session';
import { rawControls } from '../../features/game-menu/raw-controls.testing';
import { gameExtraElements } from './extras';
import { LoadingMenu, type PlayMenuProps } from './LoadingMenu';
import { useLoadingMenu } from './use-loading-menu';

/* The menu of a game that is still loading (#3827): the same one as while it runs. */
const api = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({})),
  role: { platformRole: 'none', capability: 'creator' },
}));
vi.mock('../../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: [], active: [], games: [] }),
  setJobPaused: vi.fn(),
}));
vi.mock('../../features/worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], feeds: [] }) }));
vi.mock('../../lib/api/auth', () => ({ signOut: api.signOut }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_one' } } }) }));
vi.mock('../admin/api', () => ({ useAdminMe: () => ({ data: api.role, attested: true }) }));

const focusGame = vi.fn();
const frame = { focusGame };
const share = vi.fn();
const bug = { file: vi.fn(), readLog: () => '', captureStills: async () => [] };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  api.role = { platformRole: 'none', capability: 'creator' };
});

type Props = Partial<PlayMenuProps> & {
  running?: boolean;

  room?: RoomSessionSnapshot;
  hosts?: boolean;
  admin?: boolean;
  rooms?: boolean;
};

function Game({ running = false, hosts = true, admin = false, rooms = false, ...menu }: Props) {
  const { open, setOpen, setMoreHost } = useGameMenu();
  const loadingMenu = useLoadingMenu({ hosts, running, room: menu.room, frame });
  useGameMenuControls(
    useMemo(
      () => ({
        actions: [
          { id: 'games', label: 'Leave game', icon: 'signOut', onPausePanel: true, onSelect: vi.fn() },
          { id: 'snapshot', label: 'Share this moment', icon: 'send', disabled: true, onSelect: share },
          { id: 'edit', label: 'Edit', icon: 'edit', onPausePanel: true, onSelect: vi.fn() },
          { id: 'ask-change', label: 'Ask for a change', icon: 'speak', onSelect: vi.fn() },
        ],
        extras: gameExtraElements('topbar', {
          gameId: 'game',
          branchId: 'main',
          buildId: 'build',
          mode: 'play',
          canEdit: true,
          canViewVersions: true,
          ...(rooms ? { authorityMode: 'host' as const } : {}),
        }),
        editorGameId: 'game',
        bug,
      }),
      [rooms],
    ),
  );
  if (loadingMenu.shown)
    return (
      <LoadingMenu
        gameId="game"
        gameTitle="Goblin Cellar"
        admin={admin}
        page={loadingMenu.page}
        setPage={loadingMenu.setPage}
        onLeave={vi.fn()}
        onRestart={vi.fn()}
        onEdit={vi.fn()}
        onMoreHost={setMoreHost}
        onResume={() => setOpen(false)}
        {...menu}
      />
    );
  return running && open ? <div role="dialog" aria-label="Paused" /> : null;
}

function renderGame(props: Props = {}) {
  const screenWith = (next: Props) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game']}>
        <GameMenuProvider>
          <StudioMenu />
          <Game {...props} {...next} />
          <input aria-label="Chat" />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { rerender } = render(screenWith({}));
  return (next: Props) => rerender(screenWith(next));
}

const names = (panel: HTMLElement) =>
  [...panel.querySelectorAll('button, a')].map((control) => control.getAttribute('aria-label') ?? control.textContent);
const menuButton = () => screen.getByRole('button', { name: 'Menu' });
const pressEscape = (target: Element = document.body) => fireEvent.keyDown(target, { key: 'Escape' });

function openMore() {
  fireEvent.click(menuButton());
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  return screen.getByRole('dialog', { name: 'More' });
}

describe('the menu while a game loads', () => {
  // Kevin, 2026-12-22, on the pause menu: "this is the menu i expect on esc or menu button click".
  it.each([
    ['the Menu button', () => fireEvent.click(menuButton())],
    ['Escape', () => pressEscape()],
  ])('is the pause menu, from %s', (_, open) => {
    renderGame();
    open();
    const panel = screen.getByRole('dialog', { name: 'Game menu' });
    expect(within(panel).getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
    expect(names(panel)).toEqual(['Resume', 'Leave game', 'Restart', 'Sound', 'Edit', 'Report a bug', 'More']);
    expect(screen.getAllByRole('dialog')).toEqual([panel]);
    expect(within(panel).getByRole('button', { name: 'Resume' })).toHaveFocus();
    expect(rawControls(panel)).toEqual([]);
  });

  it('gives somebody who only plays the same menu, without Edit', () => {
    api.role = { platformRole: 'none', capability: 'player' };
    renderGame({ playerOnly: true });
    fireEvent.click(menuButton());
    expect(names(screen.getByRole('dialog', { name: 'Game menu' }))).toEqual([
      'Resume',
      'Leave game',
      'Restart',
      'Sound',
      'Report a bug',
      'More',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(names(screen.getByRole('dialog', { name: 'More' }))).toEqual([
      'Back',
      'Share this moment',
      'Accessibility',
      'Settings',
      'Sign out',
    ]);
  });

  // Any player can host and any other can join. A page without the two rows leaves the game's own button leading nowhere.
  it('lets somebody who only plays invite and join, in a game with rooms, and gives him nothing else', () => {
    api.role = { platformRole: 'none', capability: 'player' };
    renderGame({ playerOnly: true, rooms: true });
    const rows = names(openMore());
    expect(rows).toEqual(expect.arrayContaining(['Join', 'Invite']));
    expect(rows.filter((name) => name !== 'Join' && name !== 'Invite')).toEqual([
      'Back',
      'Share this moment',
      'Accessibility',
      'Settings',
      'Sign out',
    ]);
  });

  // Kevin, 2026-12-22: no versions, releases, catalogue, resources or ask for a change in here; "put join and invite
  // half and half, make sign out always last".
  it.each([
    [false, ['Settings', 'Sign out']],
    [true, ['Settings', 'Admin', 'Sign out']],
  ])('ends More with the account, Sign out last (admin %s)', async (admin, account) => {
    renderGame({ admin });
    const more = openMore();
    await within(more).findByRole('button', { name: 'Invite' });
    expect(names(more)).toEqual(['Back', 'Share this moment', 'Accessibility', 'Join', 'Invite', ...account]);
    fireEvent.click(within(more).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
  });

  it('hands over to the running game’s menu, but keeps a page somebody has opened until he goes back', () => {
    const update = renderGame();
    const more = openMore();
    update({ running: true });
    expect(more).toBeVisible();
    fireEvent.click(within(more).getByRole('button', { name: 'Back' }));
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Paused' })]);
  });

  it('gives the game the keyboard when it starts after the menu closed', () => {
    const update = renderGame();
    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(menuButton()).toHaveFocus();
    expect(focusGame).not.toHaveBeenCalled();
    update({ running: true });
    expect(focusGame).toHaveBeenCalledOnce();
  });

  it('leaves the general menu to a screen without a game to play', () => {
    renderGame({ hosts: false });
    pressEscape();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(menuButton());
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });
});

describe('a menu that is open when the game gets ready', () => {
  it('stays as it is when the game is ready, until the match waits for somebody', () => {
    const update = renderGame();
    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    const panel = screen.getByRole('dialog', { name: 'Game menu' });
    update({ running: true, room: { status: 'reconnecting', members: {} } });
    expect(screen.getAllByRole('dialog')).toEqual([panel]);
    expect(within(panel).getByText('Reconnecting…')).toBeVisible();
    expect(within(panel).getByRole('button', { name: 'Sound' })).toHaveAttribute('aria-expanded', 'true');
    update({
      running: true,
      room: { status: 'connected', members: {}, matchPause: { by: 'u_two', name: 'Kim', resumeAt: 0 } },
    });
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Paused' })]);
    update({ running: true });
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Paused' })]);
  });

  it('gives the game the keyboard when it is closed over the running game', () => {
    const update = renderGame();
    fireEvent.click(menuButton());
    update({ running: true });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focusGame).toHaveBeenCalled();
  });
});

describe('the keys of the menu while a game loads', () => {
  it('steps back with Escape, one page at a time', () => {
    renderGame();
    const more = openMore();
    fireEvent.click(within(more).getByRole('button', { name: 'Accessibility' }));
    pressEscape(screen.getByRole('dialog', { name: 'Accessibility' }));
    pressEscape(screen.getByRole('dialog', { name: 'More' }));
    pressEscape(screen.getByRole('dialog', { name: 'Game menu' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // A press beside the buttons leaves the keyboard on the page itself.
  it('takes Escape wherever the keyboard is', () => {
    renderGame();
    openMore();
    pressEscape();
    expect(screen.getByRole('dialog', { name: 'Game menu' })).toBeVisible();
    pressEscape();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps Tab inside, and lets it go on from a slider', () => {
    renderGame();
    const tab = (control: HTMLElement) => {
      control.focus();
      return fireEvent.keyDown(control, { key: 'Tab' });
    };
    fireEvent.click(menuButton());
    tab(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accessibility' }));
    expect(tab(screen.getByRole('slider', { name: 'Screen shake' }))).toBe(true);
    tab(screen.getByRole('slider', { name: 'Effect intensity' }));
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
  });

  it('opens nothing for B on a controller, as in a running game', () => {
    renderGame();
    const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    fireEvent(document.body, Object.assign(press, { ogmGamepad: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves Escape to a text field', () => {
    renderGame();
    pressEscape(screen.getByRole('textbox', { name: 'Chat' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
