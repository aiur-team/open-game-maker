import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useRoutes } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import {
  OwnedDataSignOutPendingError,
  type OwnedDataPackListEntry,
  type OwnedDataStoreDependencies,
} from '../../features/owned-data/store';
import { authClient } from '../../lib/api/auth';
import { loadScreens } from '../../test/load-screens';
import { route } from './route';
import { SettingsDeviceActions } from './SettingsDeviceActions';

beforeAll(() => loadScreens(route));

const local = vi.hoisted(() => ({
  account: { user: { id: 'player-one' }, session: { id: 'session-one' } },
  packs: [] as OwnedDataPackListEntry[],
  list: vi.fn(),
  hasFiles: vi.fn(),
  store: vi.fn(),
  remove: vi.fn(),
  removeAll: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../../lib/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/auth')>()),
  signOut: local.signOut,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: local.account }) }));
vi.mock('./SettingsAccount', () => ({ SettingsAccount: () => null }));
vi.mock('./SettingsResources', () => ({ SettingsResources: () => null }));
vi.mock('../../features/energy/AgentDefaults', () => ({ AgentDefaults: () => null }));
vi.mock('./SettingsDevices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./SettingsDevices')>()),
  SettingsDevicesRow: () => null,
}));
vi.mock('../../features/owned-data/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/owned-data/store')>()),
  createOwnedDataStore: (dependencies: OwnedDataStoreDependencies) => ({
    listPacks: () => local.list(),
    hasCachedFiles: () => local.hasFiles(),
    importPack: (...args: unknown[]) => local.store(dependencies.currentUserId(), ...args),
    deletePack: (...args: unknown[]) => local.remove(dependencies.currentUserId(), ...args),
    deleteAll: (cleanup: { checkCurrent(): Promise<void>; finish(): Promise<void> }) =>
      local.removeAll(dependencies.currentUserId(), cleanup),
  }),
}));

beforeEach(() => {
  local.account.user.id = 'player-one';
  local.account.session.id = 'session-one';
  local.packs = [];
  local.list.mockReset().mockImplementation(async () => local.packs);
  local.hasFiles.mockReset().mockImplementation(async () => local.packs.length > 0);
  local.store.mockReset();
  local.remove.mockReset().mockImplementation(async () => {
    local.packs = [];
  });
  local.removeAll.mockReset();
  local.signOut.mockReset();
  const sessionAtom = authClient.$store.atoms.session!;
  vi.spyOn(sessionAtom, 'get').mockImplementation(() => ({ data: local.account }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/* Sign out lives on Account (#3041) and shares this files dialog; render it as Account does. */
function openSignOut() {
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/account']}>
        <SettingsDeviceActions part="sign-out" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function Routes() {
  return useRoutes([route]);
}

/* Kevin 12-18 (#3359 hierarchy): Game files lives on Devices, beside what is paired; Sign out sits on Account. */
function open(path = '/settings/devices') {
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return view;
}

async function importForm(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: 'Game files' }));
  fireEvent.click(await screen.findByRole('button', { name: /import rollercoaster tycoon 2/i }));
  return screen.getByRole('dialog');
}

function chooseFolder(dialog: HTMLElement, path = 'RCT/Data/g1.dat') {
  fireEvent.click(within(dialog).getByRole('button', { name: 'Folder' }));
  const file = new File(['synthetic'], path.split('/').at(-1)!);
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  const input = within(dialog).getByLabelText('Game folder');
  expect(input).toHaveAttribute('webkitdirectory');
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

it('states that the player needs an owned copy and stores a matching folder on the device', async () => {
  open();
  /* Kevin 12-17: Settings rows are flat like every other row in the list, never the glossy card. */
  const onDevice = screen.getByRole('region', { name: 'On this device' });
  expect(within(onDevice).getByRole('button', { name: 'Game files' })).not.toHaveClass('ogm-surface-card');
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  const dialog = await importForm();
  expect(within(dialog).getByText(/choose files from a copy you own/i)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Import files' })).toBeDisabled();
  const file = chooseFolder(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import files' }));

  await waitFor(() =>
    expect(local.store).toHaveBeenCalledWith('player-one', {
      packId: 'rct2',
      files: [{ path: 'Data/g1.dat', blob: file }],
      requiredPaths: ['Data/g1.dat'],
      provenance: 'player-confirmed',
    }),
  );
  expect(await screen.findByRole('dialog', { name: 'Game files' })).toBeInTheDocument();
});

it('keeps Game files and Sign out off Settings', () => {
  open('/settings');
  expect(screen.queryByRole('button', { name: 'Game files' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
});

it('rejects a folder with ch.dat but no g1.dat before writing files', async () => {
  open();
  const dialog = await importForm();
  chooseFolder(dialog, 'RCT/Data/ch.dat');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import files' }));

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Data/g1.dat');
  expect(local.store).not.toHaveBeenCalled();
});

it('prevents a form opened under one session from writing under another', async () => {
  open();
  const dialog = await importForm();
  chooseFolder(dialog);
  local.account.session.id = 'session-two';
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import files' }));

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('signed-in session changed');
  expect(local.store).not.toHaveBeenCalled();
});

it('lists a damaged pack and deletes it only after confirmation', async () => {
  local.packs = [{ packId: 'rct2', status: 'damaged' }];
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Game files' }));
  expect(await screen.findByText('Missing or damaged files')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete RollerCoaster Tycoon 2 files' }));
  expect(local.remove).not.toHaveBeenCalled();
  const confirm = screen.getByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete files' }));
  await waitFor(() => expect(local.remove).toHaveBeenCalledWith('player-one', 'rct2'));
  expect(await screen.findByText('No game files stored on this device.')).toBeInTheDocument();
});

it('lists cached game files while offline', async () => {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  try {
    local.packs = [{ packId: 'rct2', status: 'damaged' }];
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Game files' }));
    expect(await screen.findByRole('button', { name: 'Delete RollerCoaster Tycoon 2 files' })).toBeInTheDocument();
  } finally {
    onlineManager.setOnline(wasOnline);
  }
});

it('does not show a previously read list after refreshing device storage fails', async () => {
  local.packs = [{ packId: 'rct2', status: 'damaged' }];
  open();
  const trigger = screen.getByRole('button', { name: 'Game files' });
  fireEvent.click(trigger);
  const removeName = 'Delete RollerCoaster Tycoon 2 files';
  expect(await screen.findByRole('button', { name: removeName })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));

  local.list.mockRejectedValueOnce(new Error('Private disk path'));
  fireEvent.click(trigger);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read game files on this device.');
  expect(screen.queryByRole('button', { name: removeName })).not.toBeInTheDocument();
});

it('explains how to finish an interrupted sign-out when Game files are fenced', async () => {
  local.list.mockRejectedValueOnce(new OwnedDataSignOutPendingError());
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Game files' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Finish signing out, then sign in again');
  expect(screen.getByRole('button', { name: /import rollercoaster tycoon 2/i })).toBeDisabled();
});

it('shows sign-out recovery if another tab fences the session while the import form is open', async () => {
  local.store.mockRejectedValueOnce(new OwnedDataSignOutPendingError());
  open();
  const dialog = await importForm();
  chooseFolder(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import files' }));

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Finish signing out, then sign in again');
});

it('offers an explicit device cleanup choice before signing out with stored files', async () => {
  local.packs = [{ packId: 'rct2', status: 'damaged' }];
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  expect(within(confirm).getByRole('button', { name: 'Keep files and sign out' })).toBeInTheDocument();
  expect(within(confirm).getByRole('button', { name: 'Delete files and sign out' })).toBeInTheDocument();
  expect(local.removeAll).not.toHaveBeenCalled();
});

it('offers the cleanup choice when local storage cannot be checked', async () => {
  const unavailable = new Error('Private disk path');
  local.hasFiles.mockRejectedValue(unavailable);
  local.list.mockRejectedValue(unavailable);
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  expect(within(confirm).getByRole('button', { name: 'Keep files and sign out' })).toBeInTheDocument();
  expect(local.signOut).not.toHaveBeenCalled();
});

it('waits for device cleanup before signing out and reports a failed cleanup without signing out', async () => {
  local.packs = [{ packId: 'rct2', status: 'damaged' }];
  let failCleanup!: (error: Error) => void;
  local.removeAll.mockImplementation(
    () =>
      new Promise<void>((_resolve, reject) => {
        failCleanup = reject;
      }),
  );
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete files and sign out' }));

  expect(local.removeAll).toHaveBeenCalledWith('player-one', {
    checkCurrent: expect.any(Function),
    finish: expect.any(Function),
  });
  expect(local.signOut).not.toHaveBeenCalled();
  failCleanup(new Error('Private disk path'));
  expect(await within(confirm).findByRole('alert')).toHaveTextContent('Could not delete game files and sign out.');
  expect(local.signOut).not.toHaveBeenCalled();
});

it('binds the sign-out after cleanup to the session shown in Settings', async () => {
  local.hasFiles.mockResolvedValueOnce(true);
  local.removeAll.mockImplementationOnce(async (_user, cleanup: { finish(): Promise<void> }) => cleanup.finish());
  local.signOut.mockRejectedValueOnce(new Error('The signed-in session changed'));
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete files and sign out' }));

  expect(await within(confirm).findByRole('alert')).toHaveTextContent('Could not delete game files and sign out.');
  expect(local.signOut).toHaveBeenCalledExactlyOnceWith('session-one');
});

it('checks the live session before clearing files for the account still shown in Settings', async () => {
  local.hasFiles.mockResolvedValueOnce(true);
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ user: { id: 'player-one' }, session: { id: 'session-two' } }),
  );
  vi.stubGlobal('fetch', fetch);
  local.removeAll.mockImplementationOnce(async (_user, cleanup: { checkCurrent(): Promise<void> }) => {
    await cleanup.checkCurrent();
    local.remove('player-one');
  });
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete files and sign out' }));

  expect(await within(confirm).findByRole('alert')).toHaveTextContent('Could not delete game files and sign out.');
  const [input] = fetch.mock.calls[0]!;
  const url = new URL(String(input), window.location.origin);
  expect(url.pathname).toBe('/auth/get-session');
  expect(url.searchParams.get('disableCookieCache')).toBe('true');
  expect(url.searchParams.get('disableRefresh')).toBe('true');
  expect(local.remove).not.toHaveBeenCalled();
  expect(local.signOut).not.toHaveBeenCalled();
});

it('does not delete files or sign out another account from a previously opened dialog', async () => {
  local.packs = [{ packId: 'rct2', status: 'damaged' }];
  openSignOut();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out' });
  local.account.user.id = 'player-two';
  local.account.session.id = 'session-two';
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete files and sign out' }));

  expect(await within(confirm).findByRole('alert')).toHaveTextContent('Could not delete game files and sign out.');
  expect(local.removeAll).not.toHaveBeenCalled();
  expect(local.signOut).not.toHaveBeenCalled();
});
