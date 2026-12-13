import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  authClient: {
    signIn: {
      magicLink: vi.fn(),
      passkey: vi.fn(),
      social: vi.fn(),
    },
    passkey: { addPasskey: vi.fn() },
    useListPasskeys: vi.fn(),
  },
  authErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback),
  getAuthCapabilities: vi.fn(),
  safeNext: (value: string | null, fallback: string) => value ?? fallback,
  useSession: vi.fn(),
}));

vi.mock('../../lib/api/auth', () => auth);

import { SignInScreen } from './SignInScreen';

function renderSignIn(entry = '/signin') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/signin" element={<SignInScreen />} />
        <Route path="/games" element={<h1>Games destination</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

const withoutGoogle = () => auth.getAuthCapabilities.mockResolvedValue({ providers: ['magic-link', 'passkey'] });

function enablePasskeys() {
  vi.stubGlobal('PublicKeyCredential', {
    isConditionalMediationAvailable: vi.fn(async () => false),
  });
}

beforeEach(() => {
  auth.authClient.signIn.magicLink.mockResolvedValue({ data: { status: true }, error: null });
  auth.authClient.signIn.passkey.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  auth.authClient.signIn.social.mockResolvedValue({ data: { url: 'https://accounts.google.com' }, error: null });
  auth.authClient.passkey.addPasskey.mockResolvedValue({ data: {}, error: null });
  auth.authClient.useListPasskeys.mockReturnValue({ data: [], isPending: false });
  auth.getAuthCapabilities.mockResolvedValue({ providers: ['magic-link', 'passkey', 'google'] });
  auth.useSession.mockReturnValue({ data: null, isPending: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('SignInScreen', { timeout: 10_000 }, () => {
  it('builds the email form and passkey button from the UI library (core #2423)', async () => {
    enablePasskeys();
    withoutGoogle();
    const { container } = renderSignIn('/signin?next=%2Fgames');
    expect(await screen.findByLabelText('Email')).toHaveClass('ogm-glass-input');
    expect(container.querySelector('.auth-card')).toHaveClass('ogm-glass-pane');
    expect(screen.getByRole('button', { name: 'Send sign-in link' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByRole('button', { name: 'Use a passkey' })).toHaveClass('ogm-glass-button', 'ogm-tone-light');
  });

  it('builds Google sign-in and the passkey offer from the UI library (core #2423)', async () => {
    enablePasskeys();
    renderSignIn('/signin?next=%2Fgames');
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toHaveClass(
      'ogm-glass-button',
      'ogm-tone-go',
    );
    cleanup();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    renderSignIn('/signin?next=%2Fgames&magic=1');
    expect(await screen.findByRole('button', { name: 'Add a passkey' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByRole('button', { name: 'Not now' })).toHaveClass('ogm-glass-button', 'ogm-tone-ghost');
  });

  it('reauthenticates an existing session with a passkey and returns to work', async () => {
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    renderSignIn('/signin?next=%2Fgames&reauth=1');
    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use a passkey' }));
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('shows email first for an invite without starting passkey autofill', async () => {
    vi.stubGlobal('PublicKeyCredential', { isConditionalMediationAvailable: vi.fn(async () => true) });
    renderSignIn('/signin?next=%2Fjoin%2Ftoken');
    expect(await screen.findByLabelText('Email')).toHaveAttribute('autocomplete', 'email');
    expect(auth.authClient.signIn.passkey).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Use a passkey' })).toBeVisible();
  });

  it('leads with Google and offers no email link when Google is configured', async () => {
    enablePasskeys();
    renderSignIn('/signin?next=%2Fgames');

    const google = await screen.findByRole('button', { name: 'Continue with Google' });
    const buttons = screen.getAllByRole('button').map((button) => button.textContent);
    expect(buttons).toEqual(['Continue with Google', 'Use a passkey']);
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();

    fireEvent.click(google);
    expect(auth.authClient.signIn.social).toHaveBeenCalledWith({
      provider: 'google',
      callbackURL: '/games',
      errorCallbackURL: '/signin?next=%2Fgames',
    });
    expect(auth.authClient.signIn.magicLink).not.toHaveBeenCalled();
  });

  it('says so when Google sends the creator back with an error', async () => {
    renderSignIn('/signin?next=%2Fgames&error=unable_to_create_user');

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign in with Google.');
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  });

  it('asks Google to choose an account when switching accounts for a score claim', async () => {
    const next = '/s?pending=c4d0176e-b613-4373-aede-8c50c5e6119a';
    const params = new URLSearchParams({ next, 'switch-account': '1' });
    renderSignIn(`/signin?${params}`);

    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(auth.authClient.signIn.social).toHaveBeenCalledWith({
      provider: 'google',
      callbackURL: next,
      errorCallbackURL: `/signin?${params}`,
      additionalParams: { prompt: 'select_account' },
    });
  });

  it('sends a magic link and shows the check-email state', async () => {
    withoutGoogle();
    renderSignIn('/signin?next=%2Fgames');

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'kim@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Check your email');
    expect(auth.authClient.signIn.magicLink).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'kim@example.com', callbackURL: expect.stringContaining('/signin?') }),
    );
  });

  it('offers only magic-link sign-in on a preview build even with Google and passkeys available', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW', '1');
    vi.stubGlobal('PublicKeyCredential', { isConditionalMediationAvailable: vi.fn(async () => true) });
    renderSignIn('/signin?next=%2Fgames');

    const input = await screen.findByLabelText('Email');
    expect(input).toHaveAttribute('autocomplete', 'email');
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Send sign-in link']);
    expect(auth.authClient.signIn.passkey).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'kim@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Check your email');
    expect(auth.authClient.signIn.magicLink).toHaveBeenCalledWith({
      email: 'kim@example.com',
      callbackURL: `${window.location.origin}/signin?next=%2Fgames&magic=1`,
    });
  });

  it('returns a signed-in preview user to their destination without offering passkey enrollment', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW', '1');
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    renderSignIn('/signin?next=%2Fgames&magic=1');

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(auth.authClient.useListPasskeys).not.toHaveBeenCalled();
  });

  it('keeps the sent confirmation tied to the submitted email', async () => {
    let resolve!: (value: { data: { status: boolean }; error: null }) => void;
    auth.authClient.signIn.magicLink.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    withoutGoogle();
    renderSignIn();

    const input = await screen.findByLabelText('Email');
    fireEvent.change(input, { target: { value: 'first@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));
    fireEvent.change(input, { target: { value: 'second@example.com' } });
    await act(async () => resolve({ data: { status: true }, error: null }));

    expect(await screen.findByRole('status')).toHaveTextContent('first@example.com');
    expect(screen.queryByText(/second@example.com/)).not.toBeInTheDocument();
  });

  it('does not blame Google for an expired email link', async () => {
    withoutGoogle();
    renderSignIn('/signin?next=%2Fgames&magic=1&error=INVALID_TOKEN');

    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('falls back to the email link when the sign-in methods cannot be loaded', async () => {
    auth.getAuthCapabilities.mockRejectedValue(new Error('offline'));
    renderSignIn();

    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByRole('button', { name: /google/i })).not.toBeInTheDocument();
  });

  it('falls back to the email link while Google is not configured', async () => {
    withoutGoogle();
    renderSignIn();

    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByRole('button', { name: /google/i })).not.toBeInTheDocument();
  });

  it('calls passkey sign-in when passkeys are available', async () => {
    enablePasskeys();
    renderSignIn();

    fireEvent.click(await screen.findByRole('button', { name: 'Use a passkey' }));

    expect(auth.authClient.signIn.passkey).toHaveBeenCalledWith();
  });

  it('starts conditional passkey mediation only while the screen is mounted', async () => {
    const conditional = vi.fn(async () => true);
    vi.stubGlobal('PublicKeyCredential', { isConditionalMediationAvailable: conditional });
    withoutGoogle();
    const view = renderSignIn();

    expect(await screen.findByLabelText('Email')).toHaveAttribute('autocomplete', 'email webauthn');
    await waitFor(() => expect(auth.authClient.signIn.passkey).toHaveBeenCalledWith({ autoFill: true }));

    auth.authClient.signIn.passkey.mockClear();
    let availability!: (available: boolean) => void;
    conditional.mockReturnValueOnce(new Promise((resolve) => (availability = resolve)));
    view.unmount();
    const remounted = renderSignIn();
    remounted.unmount();
    await act(async () => availability(true));

    expect(auth.authClient.signIn.passkey).not.toHaveBeenCalled();
  });

  it('shows ordinary sign-in errors and permits a retry', async () => {
    enablePasskeys();
    auth.authClient.signIn.passkey.mockRejectedValueOnce(new Error('Passkey was cancelled.'));
    renderSignIn();

    fireEvent.click(await screen.findByRole('button', { name: 'Use a passkey' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Passkey was cancelled.');
    expect(screen.getByRole('button', { name: 'Use a passkey' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use a passkey' }));
    await waitFor(() => expect(auth.authClient.signIn.passkey).toHaveBeenCalledTimes(2));
  });

  it('offers passkey registration after a magic-link completion', async () => {
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    renderSignIn('/signin?next=%2Fgames&magic=1');

    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));

    await waitFor(() =>
      expect(auth.authClient.passkey.addPasskey).toHaveBeenCalledWith({
        fetchOptions: { signal: expect.any(AbortSignal) },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('starts only one passkey registration when activation re-enters before rendering', async () => {
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    auth.authClient.passkey.addPasskey.mockReturnValue(new Promise(() => undefined));
    const view = renderSignIn('/signin?next=%2Fgames&magic=1');

    const button = await screen.findByRole('button', { name: 'Add a passkey' });
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(auth.authClient.passkey.addPasskey).toHaveBeenCalledTimes(1);
    expect(auth.authClient.passkey.addPasskey).toHaveBeenCalledWith({
      fetchOptions: { signal: expect.any(AbortSignal) },
    });
    const signal = auth.authClient.passkey.addPasskey.mock.calls[0]?.[0]?.fetchOptions.signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('keeps passkey enrollment recoverable and prevents skipping a pending save', async () => {
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    let reject!: (error: Error) => void;
    auth.authClient.passkey.addPasskey.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
    renderSignIn('/signin?next=%2Fgames&magic=1');

    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();
    await act(async () => reject(new Error('Registration cancelled.')));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Registration cancelled. You can still sign in with an email link.',
    );
    expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('uses a fresh registration request after a failed attempt', async () => {
    enablePasskeys();
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    auth.authClient.passkey.addPasskey.mockRejectedValueOnce(new Error('Registration cancelled.'));
    renderSignIn('/signin?next=%2Fgames&magic=1');

    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    await screen.findByRole('alert');
    const firstSignal = auth.authClient.passkey.addPasskey.mock.calls[0]?.[0]?.fetchOptions.signal as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Add a passkey' }));

    expect(firstSignal.aborted).toBe(false);
    const retrySignal = auth.authClient.passkey.addPasskey.mock.calls[1]?.[0]?.fetchOptions.signal as AbortSignal;
    expect(retrySignal).not.toBe(firstSignal);
    expect(retrySignal.aborted).toBe(false);
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });

  it('sends an existing session to next', async () => {
    auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    renderSignIn('/signin?next=%2Fgames');

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
  });
});
