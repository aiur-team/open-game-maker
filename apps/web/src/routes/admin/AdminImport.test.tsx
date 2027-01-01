import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { AdminImport } from './AdminImport';
import { adminKeys } from './api';
import type { AdminImportGameResult } from './types';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({
    data: { user: { id: 'u_admin', name: 'Admin', email: 'admin@example.test' } },
  }),
}));

const ownerAccounts = [
  { userId: 'u_admin', email: 'admin@example.test', role: 'admin' },
  { userId: 'u_artist', email: 'artist@example.test', role: 'maker' },
  { userId: 'u_player', email: 'player@example.test', role: 'player' },
];
const userNames = [
  { email: 'artist@example.test', name: 'Artist' },
  { email: 'player@example.test', name: 'Player' },
];

function renderImport(
  onImport: (init: RequestInit) => Response | Promise<Response>,
  directory?: { endpoint: 'budget' | 'users'; response: () => Response | Promise<Response> },
  client = new QueryClient(),
) {
  const request = vi.fn(onImport);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (directory && url === `/api/v1/admin/${directory.endpoint}`) return directory.response();
      if (url === '/api/v1/admin/budget') return Response.json({ accounts: ownerAccounts });
      if (url === '/api/v1/admin/users') return Response.json({ users: userNames });
      if (url === '/api/v1/admin/games/import') return request(init);
      throw new Error(`Unexpected API request: ${url}`);
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings/tools/import']}>
        <Routes>
          <Route path="/settings/tools/import" element={<AdminImport />} />
          <Route path="/registered-game" element={<h1>Registered game page</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return request;
}

async function fillImport(repo: string) {
  await screen.findByLabelText('Title');
  const valuesByField = {
    Title: 'Test Game',
    Repository: repo,
    Folder: 'games/test-game',
    Port: '4031',
    Checkout: '/srv/games',
  };
  for (const [label, value] of Object.entries(valuesByField)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
}

function imported() {
  return Response.json(
    {
      id: 'g_test',
      ownerId: 'u_artist',
      title: 'Registered Game',
      slug: 'registered-game',
      visibility: 'private',
      repoVisibility: 'public',
      createdAt: '2026-12-12T00:00:00.000Z',
      delistedAt: null,
      repo: { owner: 'example', name: 'source', url: 'https://github.com/example/source' },
      descriptionCheck: 'unchecked',
      daemon: { slug: 'registered-game', port: 4031, repo: 'example/source', checkoutPath: '/srv/games' },
    } satisfies AdminImportGameResult,
    { status: 201 },
  );
}

function expiredProof() {
  return Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('imports a GitHub URL with the selected owner and visibility and opens the registered game', async () => {
  let finishImport!: (response: Response) => void;
  const request = renderImport(() => new Promise<Response>((resolve) => (finishImport = resolve)));
  await fillImport('https://github.com/example/source.git');
  await screen.findByRole('option', { name: 'Artist' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Owner' }), { target: { value: 'u_artist' } });
  fireEvent.click(within(screen.getByRole('group', { name: 'Game' })).getByRole('button', { name: 'Private' }));
  fireEvent.click(within(screen.getByRole('group', { name: 'Repo' })).getByRole('button', { name: 'Public' }));
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));

  const pending = await screen.findByRole('button', { name: 'Importing…' });
  expect(pending).toBeDisabled();
  fireEvent.submit(pending.closest('form')!);
  expect(request).toHaveBeenCalledTimes(1);
  const [init] = request.mock.calls[0]!;
  expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
  expect(new Headers(init.headers).get('x-ogm-expected-user-id')).toBe('u_admin');
  expect(JSON.parse(String(init.body))).toEqual({
    title: 'Test Game',
    ownerId: 'u_artist',
    repo: { owner: 'example', name: 'source', path: 'games/test-game' },
    daemon: { port: 4031, checkoutPath: '/srv/games' },
    visibility: 'private',
    repoVisibility: 'public',
  });
  finishImport(imported());
  expect(await screen.findByRole('heading', { name: 'Imported' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Registered Game' })).toHaveFocus();
  expect(screen.getByText('/registered-game')).toBeVisible();
  expect(screen.getByText('example/source')).toBeVisible();
  expect(screen.getByText('Port 4031 · /srv/games')).toBeVisible();
  expect(screen.getByText('Artist')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open game' }));
  expect(await screen.findByRole('heading', { name: 'Registered game page' })).toBeVisible();
});

it('imports a GitHub repository page URL with a query and fragment', async () => {
  const request = renderImport(imported);
  await fillImport('https://github.com/example/source?tab=readme-ov-file#usage');
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));

  expect(await screen.findByRole('heading', { name: 'Imported' })).toBeVisible();
  const [init] = request.mock.calls[0]!;
  expect(JSON.parse(String(init.body))).toMatchObject({
    repo: { owner: 'example', name: 'source', path: 'games/test-game' },
  });
});

it('reports an invalid owner inline and retains the draft for retry with the default owner', async () => {
  const request = renderImport((init) =>
    JSON.parse(String(init.body)).ownerId === 'u_player'
      ? Response.json({ error: 'account_not_found' }, { status: 404 })
      : imported(),
  );
  await fillImport('example/source');
  await screen.findByRole('option', { name: 'Player' });
  const owner = screen.getByRole('combobox', { name: 'Owner' });
  fireEvent.change(owner, { target: { value: 'u_player' } });
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  const error = await screen.findByRole('alert');
  const message = "Players can't own a game. Pick a maker or admin.";
  expect(error).toHaveTextContent(message);
  expect(owner).toHaveAttribute('aria-invalid', 'true');
  expect(owner).toHaveAccessibleDescription(message);
  expect(screen.getByLabelText('Title')).toHaveValue('Test Game');
  fireEvent.change(owner, { target: { value: '' } });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  expect(await screen.findByRole('heading', { name: 'Imported' })).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
  const [init] = request.mock.calls[1]!;
  expect(JSON.parse(String(init.body))).not.toHaveProperty('ownerId');
  expect(JSON.parse(String(init.body))).toMatchObject({ visibility: 'listed', repoVisibility: 'private' });
  fireEvent.click(screen.getByRole('button', { name: 'Import another' }));
  expect(await screen.findByRole('heading', { name: 'Import a game' })).toBeVisible();
  expect(screen.getByLabelText('Title')).toHaveValue('');
});

it('validates the repository URL and checkout before posting and reports registration conflicts', async () => {
  const request = renderImport(() => Response.json({ error: 'daemon_port_taken' }, { status: 409 }));
  await fillImport('https://other.example/source/game');
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a GitHub repository URL or owner/repository.');
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Repository'), { target: { value: 'example/source' } });
  fireEvent.change(screen.getByLabelText('Checkout'), { target: { value: '~/games' } });
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the full checkout path on the server, starting with /.');
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Checkout'), { target: { value: '/srv/games' } });
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A daemon is already using this port.'));
  expect(screen.getByLabelText('Repository')).toHaveValue('example/source');
});

it.each([
  { endpoint: 'budget', cached: false },
  { endpoint: 'users', cached: false },
  { endpoint: 'budget', cached: true },
  { endpoint: 'users', cached: true },
] as const)(
  'waits for the $endpoint lookup before accepting a draft when proof is expired (cached=$cached)',
  async ({ endpoint, cached }) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });
    if (cached) {
      client.setQueryData(adminKeys.budget(), { accounts: ownerAccounts });
      client.setQueryData(adminKeys.users(), { users: userNames });
    }
    let finishLookup!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => (finishLookup = resolve));
    const request = renderImport(imported, { endpoint, response: () => response }, client);

    expect(screen.getByRole('status')).toHaveTextContent('Checking sign-in and loading owners…');
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    finishLookup(expiredProof());

    expect(await screen.findByRole('link', { name: 'Sign in again' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  },
);

it('keeps the draft when a directory refresh reports expired proof', async () => {
  const client = new QueryClient();
  const readBudget = vi.fn(expiredProof).mockImplementationOnce(() => Response.json({ accounts: ownerAccounts }));
  const request = renderImport(imported, { endpoint: 'budget', response: readBudget }, client);
  await fillImport('example/source');

  void client.invalidateQueries({ queryKey: adminKeys.budget() });

  expect(await screen.findByRole('link', { name: 'Sign in again' })).toBeVisible();
  const submit = screen.getByRole('button', { name: 'Import' });
  expect(submit).toBeDisabled();
  expect(screen.getByLabelText('Title')).toHaveValue('Test Game');
  fireEvent.submit(submit.closest('form')!);
  expect(request).not.toHaveBeenCalled();
});

it('keeps the draft and offers sign-in when submit reports expired proof', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  const request = renderImport(expiredProof);
  await fillImport('example/source');
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));

  expect(await screen.findByRole('link', { name: 'Sign in again' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
  expect(screen.getByLabelText('Repository')).toHaveValue('example/source');
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
  expect(request).toHaveBeenCalledTimes(1);
});

it('keeps the draft when registration detects a different signed-in account', async () => {
  renderImport(() => Response.json({ error: 'admin_account_changed' }, { status: 409 }));
  await fillImport('example/source');
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Your account changed. Reload this page to continue.');
  expect(screen.getByLabelText('Title')).toHaveValue('Test Game');
  expect(screen.getByLabelText('Repository')).toHaveValue('example/source');
});
