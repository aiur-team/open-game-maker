import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Oversight } from './Oversight';
import { adminRequest } from './api';

vi.mock('./api', () => ({
  adminKeys: { builds: () => ['builds'] },
  invalidateAdmin: vi.fn(async () => undefined),
  adminRequest: vi.fn(async (_path: string, init?: RequestInit) => (init ? undefined : { userIds: [] })),
  useAdminBuilds: () => ({
    isPending: false,
    isError: false,
    data: {
      builds: [],
      games: [
        {
          id: 'g',
          ownerId: 'o',
          title: 'Soon',
          visibility: 'listed',
          releaseState: 'coming_soon',
          delistedAt: null,
          publishedReleaseId: null,
          publishedVersion: null,
        },
        {
          id: 'released',
          ownerId: 'o',
          title: 'Released game',
          visibility: 'listed',
          releaseState: 'released',
          delistedAt: null,
          publishedReleaseId: 'r1',
          publishedVersion: '1.2.0',
        },
      ],
      accounts: [{ userId: 'tester', email: 'tester@example.test' }],
    },
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows the live version for published games and labels unpublished games', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Oversight />
    </QueryClientProvider>,
  );
  const draft = screen.getByRole('row', { name: /^Soon / });
  const published = screen.getByRole('row', { name: /^Released game / });
  expect(within(draft).getByRole('cell', { name: 'Not published' })).toBeVisible();
  expect(within(published).getByRole('cell', { name: '1.2.0' })).toBeVisible();
});

it('grants early access to a selected member', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Oversight />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.change(screen.getByLabelText('Tester email'), { target: { value: 'tester@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(adminRequest).toHaveBeenCalledWith('/admin/games/g/early-access', {
      method: 'POST',
      json: { email: 'tester@example.test' },
    }),
  );
});

it('confirms in a library alert dialog with library controls (core #2423)', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Oversight />
    </QueryClientProvider>,
  );
  const grant = screen.getByRole('button', { name: 'Grant access' });
  expect(grant).toHaveClass('ogm-glass-button', 'ogm-size-sm');
  fireEvent.click(grant);
  const dialog = screen.getByRole('alertdialog', { name: 'Grant early access?' });
  expect(dialog).toHaveClass('ogm-glass-sheet', 'ogm-dialog');
  expect(screen.getByLabelText('Tester email')).toHaveClass('ogm-glass-input');
  expect(screen.getByRole('button', { name: 'Confirm' })).toHaveClass('ogm-glass-button', 'ogm-tone-danger');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
