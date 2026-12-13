import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Oversight } from './Oversight';
import { adminRequest, invalidateAdmin } from './api';

vi.mock('./api', () => ({
  adminKeys: { builds: () => ['builds'] },
  invalidateAdmin: vi.fn(async () => undefined),
  adminRequest: vi.fn(),
  useAdminBuilds: () => ({
    isPending: false,
    isError: false,
    data: {
      builds: [],
      games: [
        { id: 'g', ownerId: 'o', title: 'Soon', visibility: 'listed', releaseState: 'coming_soon', delistedAt: null },
        { id: 'live', ownerId: 'o', title: 'Live', visibility: 'listed', releaseState: 'released', delistedAt: null },
      ],
      accounts: [{ userId: 'tester', email: 'tester@example.test' }],
    },
  }),
}));

const earlyAccessUrl = '/admin/games/g/early-access';

beforeEach(() => {
  vi.mocked(adminRequest).mockImplementation(async (path, init) => {
    if (path === earlyAccessUrl && !init) return { userIds: [] };
    return undefined;
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderOversight() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })}>
      <Oversight />
    </QueryClientProvider>,
  );
}

it('grants early access to a selected member and refreshes the tester list', async () => {
  renderOversight();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.change(screen.getByLabelText('Tester email'), { target: { value: 'tester@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(adminRequest).toHaveBeenCalledWith('/admin/games/g/early-access', {
      method: 'POST',
      json: { email: 'tester@example.test' },
    }),
  );
  await waitFor(() => expect(invalidateAdmin).toHaveBeenCalledWith(['admin', 'early-access', 'g']));
});

it('loads the current testers for Coming Soon and keeps unmatched accounts removable by ID', async () => {
  vi.mocked(adminRequest).mockResolvedValue({ userIds: ['tester', 'u_missing'] });
  renderOversight();
  expect(within(screen.getByRole('row', { name: /Live/ })).queryByRole('button', { name: 'Grant access' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));

  const entries = await screen.findByRole('list', { name: 'Early-access testers' });
  expect(within(entries).getAllByRole('listitem')).toHaveLength(2);
  expect(within(entries).getByText('tester@example.test')).toBeVisible();
  expect(within(entries).getByRole('button', { name: 'Remove early access for u_missing' })).toBeVisible();
  expect(adminRequest).toHaveBeenCalledWith(earlyAccessUrl);
});

it('only deletes after confirmation and refreshes the selected game without reopening it', async () => {
  let userIds = ['tester', 'u_other'];
  vi.mocked(adminRequest).mockImplementation(async (path, init) => {
    if (path === earlyAccessUrl && !init) return { userIds };
    if (path === `${earlyAccessUrl}/tester` && init?.method === 'DELETE') {
      userIds = ['u_other'];
      return undefined;
    }
    throw new Error(`Unexpected request ${path}`);
  });
  renderOversight();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Remove early access for tester@example.test' }));

  const confirm = screen.getByRole('alertdialog', { name: 'Remove early access?' });
  expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
  expect(within(confirm).getByText('tester@example.test')).toBeVisible();
  fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
  expect(adminRequest).not.toHaveBeenCalledWith(`${earlyAccessUrl}/tester`, { method: 'DELETE' });

  fireEvent.click(await screen.findByRole('button', { name: 'Remove early access for tester@example.test' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));
  const list = await screen.findByRole('list', { name: 'Early-access testers' });
  expect(within(list).queryByText('tester@example.test')).not.toBeInTheDocument();
  expect(within(list).getByText('u_other')).toBeVisible();
  expect(adminRequest).toHaveBeenCalledWith(`${earlyAccessUrl}/tester`, { method: 'DELETE' });
  expect(vi.mocked(adminRequest).mock.calls.filter(([path, init]) => path === earlyAccessUrl && !init)).toHaveLength(2);
});

it('leaves the selected tester in the confirmation when removal is rejected', async () => {
  vi.mocked(adminRequest).mockImplementation(async (path, init) => {
    if (path === earlyAccessUrl && !init) return { userIds: ['tester'] };
    throw new Error('Unable to remove access');
  });
  renderOversight();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Remove early access for tester@example.test' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t remove early access. Try again.');
  const confirm = screen.getByRole('alertdialog', { name: 'Remove early access?' });
  expect(within(confirm).getByText('tester@example.test')).toBeVisible();
  expect(within(confirm).getByRole('button', { name: 'Remove access' })).toBeEnabled();
});
