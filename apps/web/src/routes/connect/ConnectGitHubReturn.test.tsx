import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  GITHUB_UNAVAILABLE: 'Connecting GitHub isn’t available yet.',
  REPO_VISIBILITY_KEY: 'ogm.repoVisibility',
  authErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback),
  connectGitHubInstallation: vi.fn(),
  getGitHubStatus: vi.fn(),
  getRepoVisibilityDefault: vi.fn(),
  gitHubInstallUrl: vi.fn(),
  readGitHubInstallState: vi.fn(),
  safeNext: (value: string | null, fallback: string) => value ?? fallback,
  setRepoVisibilityDefault: vi.fn(),
  useSession: () => ({ data: { user: { id: 'creator' } } }),
}));
const assign = vi.fn();

vi.mock('../../lib/api/auth', () => auth);

import { ApiError } from '../../lib/api/client';
import { ConnectGitHubScreen } from './ConnectGitHubScreen';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderConnect(entry = '/connect/github') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/connect/github"
          element={
            <>
              <ConnectGitHubScreen />
              <LocationProbe />
            </>
          }
        />
        <Route path="/all" element={<h1>Games destination</h1>} />
        <Route path="/settings" element={<h1>Settings destination</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, assign });
  auth.gitHubInstallUrl.mockImplementation(
    (next: string) => `https://github.com/apps/ogm/installations/new?state=${encodeURIComponent(next)}`,
  );
  auth.connectGitHubInstallation.mockResolvedValue({ connected: true, login: 'octocat' });
  auth.readGitHubInstallState.mockReturnValue('/all');
  auth.getGitHubStatus.mockResolvedValue({ connected: false });
  auth.getRepoVisibilityDefault.mockReturnValue('private');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('back from GitHub', () => {
  it.each([
    [new ApiError(409, { error: 'github_installation_in_use' }), 'Sign in with that one.'],
    [new ApiError(404, { error: 'github_installation_not_found' }), 'Connect GitHub again.'],
    [new Error('offline'), 'Try again in a minute.'],
  ])('says what to do after a refusal (%s), with two ways on', async (reason, advice) => {
    auth.connectGitHubInstallation.mockRejectedValueOnce(reason);
    renderConnect('/connect/github?installation_id=4242&code=code-abc&state=nonce%3A%2Fall');

    expect(await screen.findByRole('alert')).toHaveTextContent(advice);
    expect(auth.connectGitHubInstallation).toHaveBeenCalledWith('4242', 'code-abc', 'creator');
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Go on without GitHub' }));
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('offers no button on a host that cannot connect accounts', async () => {
    auth.connectGitHubInstallation.mockRejectedValueOnce(new ApiError(503, { error: 'github_oauth_unavailable' }));
    renderConnect('/connect/github?installation_id=4242&code=code-abc&state=nonce%3A%2Fall');

    expect(await screen.findByText('Connecting GitHub isn’t available yet.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Connect GitHub' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('keeps showing the account connected before when another one is refused', async () => {
    auth.connectGitHubInstallation.mockRejectedValueOnce(new Error('offline'));
    auth.getGitHubStatus.mockResolvedValue({ connected: true, login: 'octocat' });
    renderConnect('/connect/github?installation_id=4242&code=code-abc&setup_action=install&state=nonce%3A%2Fall');

    expect(await screen.findByText('@octocat')).toBeVisible();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Connect GitHub' })).toBeNull();
  });

  describe('back from GitHub after the repository list changed (#3876)', () => {
    const updated = '/connect/github?installation_id=4242&setup_action=update';

    it.each([
      ['started here', '&code=code-abc&state=nonce%3A%2Fsettings', '/settings', 'Settings destination'],
      ['started here, without a code', '&state=nonce%3A%2Fsettings', '/settings', 'Settings destination'],
      ['started in GitHub’s own settings', '', null, 'Games destination'],
    ])('says it is saved and leads back into the app: %s', async (_, query, next, destination) => {
      auth.readGitHubInstallState.mockReturnValue(next);
      auth.getGitHubStatus.mockResolvedValue({ connected: true, login: 'octocat' });
      renderConnect(updated + query);

      expect(await screen.findByRole('heading', { name: 'GitHub updated' })).toBeVisible();
      expect(screen.getByText('@octocat')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Connect GitHub' })).toBeNull();
      expect(auth.connectGitHubInstallation).not.toHaveBeenCalled();
      expect(screen.getByTestId('location')).not.toHaveTextContent('setup_action');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByRole('heading', { name: destination })).toBeVisible();
    });

    it('says so on a host that cannot connect accounts, where GitHub sends no code (Kevin’s case)', async () => {
      auth.getGitHubStatus.mockResolvedValue({ connected: false, available: false });
      renderConnect(`${updated}&state=nonce%3A%2Fall`);

      expect(await screen.findByText('Your repositories are saved.')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    });

    it('connects the account too when it was not connected yet', async () => {
      renderConnect(`${updated}&code=code-abc&state=nonce%3A%2Fall`);

      expect(await screen.findByText('@octocat')).toBeVisible();
      expect(auth.connectGitHubInstallation).toHaveBeenCalledWith('4242', 'code-abc', 'creator');
    });

    it('says that the change is saved even when the account cannot be connected', async () => {
      auth.connectGitHubInstallation.mockRejectedValueOnce(new ApiError(409, { error: 'github_installation_in_use' }));
      renderConnect(`${updated}&code=code-abc&state=nonce%3A%2Fall`);

      expect(await screen.findByText('Your repositories are saved.')).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent('Sign in with that one.');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeVisible();
    });

    it('never connects an account from a link this tab did not start', async () => {
      auth.readGitHubInstallState.mockReturnValue(null);
      renderConnect(`${updated}&code=forged&state=forged%3A%2Fall`);

      expect(await screen.findByRole('heading', { name: 'GitHub updated' })).toBeVisible();
      expect(auth.connectGitHubInstallation).not.toHaveBeenCalled();
    });
  });
});
