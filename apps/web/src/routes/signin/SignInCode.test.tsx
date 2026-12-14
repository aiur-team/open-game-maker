import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  authClient: {
    signIn: { magicLink: vi.fn(), emailOtp: vi.fn(), passkey: vi.fn() },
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

function renderSignIn(entry = '/signin?next=%2Fgames') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/signin" element={<SignInScreen />} />
        <Route path="/games" element={<h1>Games destination</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

const signedIn = () => auth.useSession.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
const enablePasskeys = () =>
  vi.stubGlobal('PublicKeyCredential', { isConditionalMediationAvailable: vi.fn(async () => false) });

async function sendLink(email = 'kim@example.com') {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));
  return screen.findByLabelText('Enter code');
}

function enterCode(code: string) {
  fireEvent.change(screen.getByLabelText('Enter code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => {
  auth.authClient.signIn.magicLink.mockResolvedValue({ data: { status: true }, error: null });
  auth.authClient.signIn.emailOtp.mockImplementation(async () => {
    signedIn();
    return { data: {}, error: null };
  });
  auth.authClient.useListPasskeys.mockReturnValue({ data: [], isPending: false });
  auth.getAuthCapabilities.mockResolvedValue({ providers: ['magic-link', 'passkey'] });
  auth.useSession.mockReturnValue({ data: null, isPending: false });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('emailed sign-in code', () => {
  it('signs in with the code and goes to the destination', async () => {
    renderSignIn();
    expect(await sendLink()).toHaveAttribute('autocomplete', 'one-time-code');
    enterCode(' 123 456 ');

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(auth.authClient.signIn.emailOtp).toHaveBeenCalledWith({ email: 'kim@example.com', otp: '123456' });
    expect(localStorage.length).toBe(0);
  });

  it('offers a passkey after a code sign-in, like after the link', async () => {
    enablePasskeys();
    renderSignIn();
    await sendLink();
    enterCode('123456');

    expect(await screen.findByRole('button', { name: 'Add a passkey' })).toBeVisible();
  });

  it('keeps the code step when the home-screen app reloads, for as long as the code lasts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    renderSignIn();
    await sendLink();
    cleanup();
    renderSignIn('/signin');
    expect(await screen.findByLabelText('Enter code')).toBeVisible();
    cleanup();

    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    renderSignIn('/signin');
    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByLabelText('Enter code')).not.toBeInTheDocument();
  });

  it('forgets the address on "Use another email"', async () => {
    renderSignIn();
    await sendLink();
    fireEvent.click(screen.getByRole('button', { name: 'Use another email' }));

    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(localStorage.length).toBe(0);
  });

  it('says why a code failed and lets the player try again', async () => {
    auth.authClient.signIn.emailOtp.mockResolvedValue({
      data: null,
      error: { code: 'INVALID_OTP', message: 'Invalid OTP' },
    });
    renderSignIn();
    await sendLink();
    enterCode('000000');

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});

describe('preview build', () => {
  it('offers the email link and a passkey, without Google or passkey autofill being required', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW', '1');
    enablePasskeys();
    renderSignIn();

    expect(await screen.findByLabelText('Email')).toHaveAttribute('autocomplete', 'email webauthn');
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Send sign-in link',
      'Use a passkey',
    ]);
    expect(auth.getAuthCapabilities).not.toHaveBeenCalled();
    await sendLink();
    expect(auth.authClient.signIn.magicLink).toHaveBeenCalledWith({
      email: 'kim@example.com',
      callbackURL: `${window.location.origin}/signin?next=%2Fgames&magic=1`,
    });
  });

  it('returns a signed-in preview user to their destination without offering passkey enrollment', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW', '1');
    enablePasskeys();
    signedIn();
    renderSignIn('/signin?next=%2Fgames&magic=1');

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(auth.authClient.useListPasskeys).not.toHaveBeenCalled();
  });
});
