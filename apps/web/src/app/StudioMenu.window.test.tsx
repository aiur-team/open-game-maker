import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { composerControls, enterComposerText } from '../features/build-chat/composer.testing';
import { closeConversation, openTask } from '../features/build-chat/conversation';
import { WindowMenuLink } from '../features/worker-builds/WindowMenuLink';
import { GameMenuProvider } from './GameMenu';
import { queryClient } from './query';
import { StudioMenu } from './StudioMenu';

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
const beside = () => document.querySelector('.game-menu-shade, .studio-menu-tray')!;

it.each(['/all', '/settings'])('opens over the chat on %s, and every way out of it returns there', async (page) => {
  const { chat, link, openMenu } = await menuOverWindow(page);
  const waysBack = {
    'the X': (menu: HTMLElement) => fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' })),
    Escape: () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }),
    'a tap beside it': () => {
      fireEvent.pointerDown(beside());
      fireEvent.click(beside());
    },
  };
  for (const [name, back] of Object.entries(waysBack)) {
    const menu = openMenu();
    expect(within(menu).getByRole('button', { name: 'Close menu' }), name).toHaveFocus();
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
it.each(['/all', '/settings'])('stays open on %s when a press that began in it ends beside it', async (page) => {
  const menu = (await menuOverWindow(page)).openMenu();
  fireEvent.pointerDown(within(menu).getByRole('button', { name: 'Close menu' }));
  fireEvent.click(beside());
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBe(menu);
});

it.each(['/all', '/settings'])('leads from the chat on %s to the requests of every game', async (page) => {
  const { chat, openMenu } = await menuOverWindow(page);
  fireEvent.click(within(openMenu()).getByRole('button', { name: /^Requests/ }));
  expect(chat).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Back to menu' }));
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
});

it('leaves the chat for Activity, which shows in the menu', async () => {
  const { chat, openMenu } = await menuOverWindow('/all');
  const menu = openMenu();
  fireEvent.click(within(menu).getByRole('button', { name: /^Activity/ }));
  expect(chat).not.toBeInTheDocument();
  expect(within(menu).getByRole('region', { name: 'Activity' })).toBeVisible();
  // The window doesn't hand the focus back to the page, which is under the menu.
  expect(menu).toContainElement(document.activeElement as HTMLElement);
});

it('puts a task that is picked in the menu in the place of the one under it', async () => {
  const { chat, openMenu } = await menuOverWindow('/settings');
  openMenu();
  act(() => openTask({ gameId: 'g_own', ticket: '58', title: 'Light the cellar' }, 'owner'));
  expect(await screen.findByRole('dialog', { name: 'Light the cellar' })).not.toHaveAttribute('inert');
  expect(chat).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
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
