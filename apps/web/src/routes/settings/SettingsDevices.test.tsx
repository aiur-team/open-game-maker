import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useRoutes } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import type { DeviceSummary } from '@ogm/contracts/devices';

import { loadScreens } from '../../test/load-screens';
import { route } from './route';

beforeAll(() => loadScreens(route));

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'test-owner' } } }) }));
vi.mock('./SettingsAccount', () => ({ SettingsAccount: () => null }));
vi.mock('./SettingsResources', () => ({ SettingsResources: () => null }));

const handheld: DeviceSummary = {
  deviceId: 'dev_01JF0000000000000000000000',
  name: 'Kitchen Miyoo',
  kind: 'miyoo',
  runtime: '0.3.0',
  pairedVia: 'bundle',
  createdAt: '2026-12-11T10:00:00.000Z',
  lastSeenAt: '2026-12-12T11:50:00.000Z',
};
const deck: DeviceSummary = {
  ...handheld,
  deviceId: 'dev_01JF0000000000000000000001',
  name: 'Living room Deck',
  kind: 'steamdeck',
  lastSeenAt: null,
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function Routes() {
  return useRoutes([route]);
}

function open(path = '/settings/devices') {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={[path]}>
        <Routes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('links through the normal Settings route and renders both active devices with last-seen information', async () => {
  const fetch = vi.fn(async () => json({ devices: [handheld, deck] }));
  vi.stubGlobal('fetch', fetch);
  open('/settings');

  const link = await screen.findByRole('link', { name: 'Devices' });
  await waitFor(() => expect(link).toHaveAccessibleDescription(/2 devices/));
  expect(link).toHaveAttribute('href', '/settings/devices');
  fireEvent.click(link);
  expect(screen.getByRole('heading', { name: 'Devices' })).toBeVisible();
  const list = screen.getByRole('region', { name: 'Paired devices' });
  expect(within(list).getByDisplayValue(handheld.name)).toBeVisible();
  expect(within(list).getByDisplayValue(deck.name)).toBeVisible();
  expect(within(list).getByText(/Last seen/)).toHaveAttribute('datetime', handheld.lastSeenAt);
  expect(within(list).getByText(/Steam Deck · Never seen/)).toBeVisible();
  expect(fetch).toHaveBeenCalledWith('/api/v1/me/devices', expect.objectContaining({ credentials: 'include' }));
});

/* Kevin 12-18 (#3359 hierarchy board): Devices lists what is paired under its own caption, even when nothing is. */
it('shows an empty Paired section as a row under its caption', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json({ devices: [] })),
  );
  open();
  const list = screen.getByRole('region', { name: 'Paired devices' });
  expect(within(list).getByRole('heading', { name: 'Paired' })).toBeVisible();
  expect((await within(list).findByText('No paired devices')).closest('.settings-row')).not.toBeNull();
});

it('renames a device inline through its owner endpoint', async () => {
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === 'PATCH' ? json({ ...handheld, name: 'Travel Miyoo' }) : json({ devices: [handheld, deck] }),
  );
  vi.stubGlobal('fetch', fetch);
  open();
  const input = await screen.findByRole('textbox', { name: `Device name for ${handheld.name}` });
  fireEvent.change(input, {
    target: { value: 'Travel Miyoo' },
  });
  expect(screen.getByRole('button', { name: 'Save device name' })).toBeEnabled();
  fireEvent.keyDown(input, { key: 'Enter' });

  expect(await screen.findByRole('textbox', { name: 'Device name for Travel Miyoo' })).toHaveValue('Travel Miyoo');
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/me/devices/${handheld.deviceId}`,
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ name: 'Travel Miyoo' }) }),
  );
  expect(screen.getByDisplayValue(deck.name)).toBeVisible();
});

it('confirms removal, permits cancellation, and lets a failed revocation be retried', async () => {
  let removals = 0;
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== 'DELETE') return json({ devices: [handheld, deck] });
    removals += 1;
    return removals === 1 ? json({ error: 'unavailable' }, 503) : new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetch);
  open();

  const remove = await screen.findByRole('button', { name: `Remove ${handheld.name}` });
  fireEvent.click(remove);
  const dialog = screen.getByRole('dialog', { name: `Remove ${handheld.name}?` });
  const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
  expect(cancel).toHaveFocus();
  fireEvent.keyDown(cancel, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(removals).toBe(0);

  fireEvent.click(remove);
  fireEvent.click(screen.getByRole('button', { name: 'Remove device' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove this device.');
  expect(screen.getByDisplayValue(handheld.name)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Remove device' }));
  await waitFor(() => expect(screen.queryByDisplayValue(handheld.name)).toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByDisplayValue(deck.name)).toBeVisible();
  expect(screen.getByRole('region', { name: 'Paired devices' })).toHaveFocus();
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/me/devices/${handheld.deviceId}`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});
