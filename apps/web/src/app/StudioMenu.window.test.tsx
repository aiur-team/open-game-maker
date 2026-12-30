import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { composerControls, enterComposerText } from '../features/build-chat/composer.testing';
import { closeConversation, openTask } from '../features/build-chat/conversation';
import { WindowMenuLink } from '../features/worker-builds/WindowMenuLink';
import { GameMenuProvider } from './GameMenu';
import { queryClient } from './query';
import { StudioMenu } from './StudioMenu';
import { loadAllWindows } from '../test/load-screens';

beforeAll(loadAllWindows);

const answers: Record<string, unknown> = {
  '/auth/get-session': { user: { id: 'owner' }, session: { id: 'session' } },
  '/me': { user: { id: 'owner' }, capability: 'creator', platformRole: 'none', commandOwner: false },
  '/games': { games: [{ id: 'g_own', title: 'Goblin Cellar', ownerId: 'owner', slug: null }] },
  '/jobs?gameId=g_own': { jobs: [] },
  '/games/g_own/tickets/57/conversation': { messages: [] },
  '/games/g_own/tickets/58/conversation': { messages: [] },
};
beforeEach(() => {
  vi.stubGlobal('fetch', async (input: unknown) => {
    const { pathname, search } = new URL(String(input), location.origin);
    return Response.json(answers[pathname.replace('/api/v1', '') + search] ?? {});
  });
});
afterEach(() => {
  act(closeConversation);
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

/** Opens a task's window on a page, leaves a message half written and opens the Menu. */
async function menuOverWindow(page: string) {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[page]}>
        <GameMenuProvider>
          <StudioMenu />
          <button>On the page</button>
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: /^Menu/ });
  screen.getByRole('button', { name: 'On the page' }).focus();
  act(() => openTask({ gameId: 'g_own', ticket: '57', title: 'Fix door angles' }, 'owner'));
  const chat = await screen.findByRole('dialog', { name: 'Fix door angles' });
  await waitFor(() => composerControls(chat));
  enterComposerText('Make the gate taller', chat);
  const link = within(chat).getByRole('link', { name: /^Menu/ });
  const openMenu = () => {
    fireEvent.click(link);
    return screen.getByRole('dialog', { name: 'Menu' });
  };
  return { chat, link, openMenu };
}
// Each has a menu of its own, and none of them stands between the chat and the menu that the board shows.
const PAGES = ['/all', '/all/activity?game=g_own', '/settings', '/g/g_own?mode=edit'];
const rows = (menu: HTMLElement) =>
  [...menu.querySelectorAll('button, a')].map((row) => row.getAttribute('aria-label') ?? row.textContent?.trim());

it.each(PAGES)('opens the same menu over the chat on %s, and every way out of it returns there', async (page) => {
  const { chat, link, openMenu } = await menuOverWindow(page);
  const waysBack = {
    'the X': (menu: HTMLElement) => fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' })),
    Escape: () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }),
    'a tap beside it': (menu: HTMLElement) => {
      fireEvent.pointerDown(menu);
      fireEvent.click(menu);
    },
  };
  for (const [name, back] of Object.entries(waysBack)) {
    const menu = openMenu();
    expect(within(menu).getByRole('button', { name: 'Close menu' }), name).toHaveFocus();
    expect(rows(menu).slice(1), name).toEqual([
      'Close menu',
      'Requests, 0 open',
      'Activity',
      'Catalogue',
      'Report a bug',
      'Settings',
      'Sign out',
    ]);
    // Nothing in the chat answers under the menu, and its half-written message stays.
    expect(chat, name).toHaveAttribute('inert');
    back(menu);
    expect(screen.queryByRole('dialog', { name: 'Menu' }), name).toBeNull();
    expect(chat, name).not.toHaveAttribute('inert');
    await waitFor(() => expect(link, name).toHaveFocus());
    expect(composerControls(chat).input, name).toHaveValue('Make the gate taller');
  }
});

// Selecting text in the menu can end beside it, and the browser calls that a click on what is around both ends.
it('stays open when a press that began in it ends beside it', async () => {
  const menu = (await menuOverWindow('/all')).openMenu();
  fireEvent.pointerDown(within(menu).getByRole('button', { name: 'Close menu' }));
  fireEvent.click(menu);
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBe(menu);
});

it('shows a bug report in the menu, with the chat still under it', async () => {
  const { chat, openMenu } = await menuOverWindow('/settings');
  const menu = openMenu();
  fireEvent.click(within(menu).getByRole('button', { name: 'Report a bug' }));
  expect(await within(menu).findByRole('textbox')).toBeVisible();
  expect(chat).toBeInTheDocument();
});

it.each(PAGES)('leads from the chat on %s to the requests of every game', async (page) => {
  const { chat, openMenu } = await menuOverWindow(page);
  fireEvent.click(within(openMenu()).getByRole('button', { name: /^Requests/ }));
  expect(chat).not.toBeInTheDocument();
  expect(await screen.findByRole('dialog', { name: 'Tasks' })).toHaveAttribute('data-task-scope', 'all');
  // Enter and Escape act on the list, not on the menu that opened under it.
  const back = screen.getByRole('button', { name: 'Back to menu' });
  expect(back).toHaveFocus();
  fireEvent.click(back);
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
});

it.each(PAGES)('leaves the chat on %s for Activity in the menu of the page', async (page) => {
  const { chat, openMenu } = await menuOverWindow(page);
  fireEvent.click(within(openMenu()).getByRole('button', { name: 'Activity' }));
  expect(chat).not.toBeInTheDocument();
  const menu = screen.getByRole('dialog', { name: 'Menu' });
  expect(within(menu).getByRole('region', { name: 'Activity' })).toBeVisible();
  // The window doesn't hand the focus back to the page, which is under the menu, nor to a part the builds hide.
  expect(within(menu).getByRole('button', { name: 'Close activity' })).toHaveFocus();
});

it('puts a task that is picked in the menu in the place of the one under it', async () => {
  const { chat, openMenu } = await menuOverWindow('/settings');
  openMenu();
  act(() => openTask({ gameId: 'g_own', ticket: '58', title: 'Light the cellar' }, 'owner'));
  expect(await screen.findByRole('dialog', { name: 'Light the cellar' })).not.toHaveAttribute('inert');
  expect(chat).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
});

// The editor keeps a task's chat in its panel: that chat, and the Menu in it, is still there when the menu has closed.
it('leaves the keyboard to the Executor chat that Ask opens, and gets it back', async () => {
  vi.stubGlobal('fetch', async (input: unknown) => {
    const { pathname, search } = new URL(String(input), location.origin);
    const path = pathname.replace('/api/v1', '');
    if (path === '/me') return Response.json({ user: { id: 'owner' }, capability: 'creator', commandOwner: true });
    if (path === '/me/executor/thread/messages') return Response.json({ messages: [], queued: [], next_after: 0 });
    return Response.json(answers[path + search] ?? {});
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/g/g_own?mode=edit']}>
        <GameMenuProvider>
          <StudioMenu />
          <WindowMenuLink count={0} />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const link = screen.getByRole('link', { name: /^Menu/ });
  fireEvent.click(link);
  fireEvent.click(await screen.findByRole('button', { name: 'Ask' }));
  const close = await screen.findByRole('button', { name: 'Close' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Escape' });
  expect(close).not.toBeInTheDocument();
  expect(link).toHaveFocus();
});

it('stays a link to the requests on a screen without the menu', () => {
  render(<WindowMenuLink count={2} />);
  const link = screen.getByRole('link', { name: 'Menu, 2 requests' });
  expect(link).toHaveAttribute('href', '/all?menu=reviews');
  const followed = vi.fn((event: Event) => {
    expect(event.defaultPrevented).toBe(false);
    event.preventDefault();
  });
  // After the link's own handler, which the menu would answer.
  document.addEventListener('click', followed, { once: true });
  fireEvent.click(link);
  expect(followed).toHaveBeenCalledOnce();
});
