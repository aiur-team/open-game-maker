import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { clearViewAs } from '../../lib/api/view-as';
import { AccountScreen } from './AccountScreen';

const account = vi.hoisted(() => ({
  current: { capability: 'creator', platformRole: 'none', name: 'Kim' } as Record<string, string>,
}));

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'kim', name: 'Kim', email: 'kim@example.test' }, session: { id: 's1' } } }),
}));
vi.mock('../../lib/api/capability', () => ({
  useCapability: () => ({ data: account.current }),
  useRealAccount: () => ({ data: account.current }),
}));

afterEach(() => {
  cleanup();
  clearViewAs();
  vi.unstubAllGlobals();
});

function renderAccount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/settings/account']}>
        <AccountScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Save used to sit beside a full-width field and overflow the card, so it only appears for an actual change.
it('offers Save only once the name has changed, and sends the new name', async () => {
  const fetch = vi.fn(async (url: string) =>
    Response.json(url.endsWith('/list-user-passkeys') ? [] : { name: 'Alex' }),
  );
  vi.stubGlobal('fetch', fetch);
  renderAccount();
  expect(within(screen.getByRole('region', { name: 'Sign-in' })).getByText('kim@example.test')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Alex' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith('/api/v1/me/name', expect.objectContaining({ body: '{"name":"Alex"}' })),
  );
});

// The Account artboard: Role, then "View the app as" offering only the roles at or below the real one.
it('lets an admin view the app as any lower role, starting on their own', () => {
  account.current = { capability: 'creator', platformRole: 'admin', name: 'Kim' };
  renderAccount();
  const role = screen.getByRole('region', { name: 'Role' });
  expect(role).toHaveTextContent('PlayerGame makerAdmin');
  const viewAs = screen.getByRole('group', { name: 'View as' });
  expect(within(viewAs).getByRole('button', { name: 'Game maker' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Admin' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Player' }));
  expect(screen.getByRole('button', { name: 'Player' })).toHaveAttribute('aria-pressed', 'true');
  expect(viewAs.querySelectorAll('button')).toHaveLength(3);
});

it('offers a maker Player and Maker, and a player no lens at all', () => {
  account.current = { capability: 'creator', platformRole: 'none', name: 'Kim' };
  renderAccount();
  expect(screen.getByRole('group', { name: 'View as' }).querySelectorAll('button')).toHaveLength(2);
  cleanup();
  account.current = { capability: 'player', platformRole: 'none', name: 'Kim' };
  renderAccount();
  expect(screen.getByRole('region', { name: 'Role' })).toHaveTextContent('Player');
  expect(screen.queryByRole('group', { name: 'View as' })).toBeNull();
});

// Account board: Account title with Back and no menu; the name heads the profile pane; Sign out closes the screen.
it('lays out the Account board from library parts, with the name editable in place (core #2423)', () => {
  account.current = { capability: 'creator', platformRole: 'none', name: 'Kim' };
  renderAccount();
  expect(screen.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  const name = screen.getByRole('textbox', { name: 'Name' });
  expect(name).toHaveClass('ogm-glass-input');
  expect(name.closest('.account-profile')).toHaveClass('ogm-glass-pane');
  expect(screen.getByRole('button', { name: 'Sign out' })).toHaveClass('ogm-glass-menu-item');
});
