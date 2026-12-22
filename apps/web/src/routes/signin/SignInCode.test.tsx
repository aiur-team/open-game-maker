import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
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

const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
let session: { user: { id: string } } | null = null;
let asking = false;
const useLiveSession = () => ({
  data: useSyncExternalStore(listen, () => session),
  isPending: useSyncExternalStore(listen, () => asking),
});
const signedIn = () => {
  session = { user: { id: 'u1' } };
  listeners.forEach((listener) => listener());
};
const askAgain = (now: boolean) => {
  asking = now;
  listeners.forEach((listener) => listener());
};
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
  session = null;
  asking = false;
  auth.useSession.mockImplementation(useLiveSession);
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

  it('stays on the code step until the session arrives', async () => {
    auth.authClient.signIn.emailOtp.mockResolvedValue({ data: {}, error: null });
    renderSignIn();
    await sendLink();
    enterCode('123456');

    expect(await screen.findByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('forgets the address once a re-sign-in link completes', async () => {
    renderSignIn('/signin?next=%2Fgames&reauth=1');
    await sendLink();
    cleanup();
    signedIn();
    renderSignIn('/signin?next=%2Fgames&reauth=1&magic=1');

    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
    expect(localStorage.length).toBe(0);
  });

  it('keeps the passkey offer when the session arrives before the code request returns', async () => {
    let resolve!: (value: { data: object; error: null }) => void;
    auth.authClient.signIn.emailOtp.mockReturnValue(new Promise((done) => (resolve = done)));
    enablePasskeys();
    renderSignIn();
    await sendLink();
    enterCode('123456');
    act(() => signedIn());
    // The code step holds the screen: leaving now would mount the destination and drop the passkey offer.
    expect(screen.queryByRole('heading', { name: 'Games destination' })).not.toBeInTheDocument();
    await act(async () => resolve({ data: {}, error: null }));

    expect(await screen.findByRole('button', { name: 'Add a passkey' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Games destination' })).not.toBeInTheDocument();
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
});

// #3912: a look at the email and back asks again who is signed in, and on mobile data the answer takes a while.
it('keeps the typed digits while the session is asked again', async () => {
  renderSignIn();
  await sendLink();
  fireEvent.change(screen.getByLabelText('Enter code'), { target: { value: '123' } });

  act(() => askAgain(true));
  expect(screen.getByLabelText('Enter code')).toHaveValue('123');
  act(() => askAgain(false));
  expect(screen.getByLabelText('Enter code')).toHaveValue('123');
});

it('shows nothing until the first answer, so a signed-in person never sees the form', async () => {
  asking = true;
  const { container } = renderSignIn();
  await act(async () => undefined);
  expect(container).toBeEmptyDOMElement();
});

describe('a sign-in code or link that failed', () => {
  it.each([
    ['INVALID_OTP', 'That code is not right.'],
    ['OTP_EXPIRED', 'That code has expired. Send a new link.'],
    ['TOO_MANY_ATTEMPTS', 'Too many tries. Send a new link.'],
  ])('says why a code failed (%s) and lets the player try again', async (code, message) => {
    auth.authClient.signIn.emailOtp.mockResolvedValue({ data: null, error: { code, message: code } });
    renderSignIn();
    await sendLink();
    enterCode('000000');

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.queryAllByRole('button', { name: 'Send a new link' })).toHaveLength(code === 'INVALID_OTP' ? 0 : 1);
  });

  it('sends a new link to the same address once the code is spent', async () => {
    auth.authClient.signIn.emailOtp.mockResolvedValue({ data: null, error: { code: 'OTP_EXPIRED' } });
    renderSignIn();
    await sendLink();
    enterCode('000000');
    fireEvent.click(await screen.findByRole('button', { name: 'Send a new link' }));

    await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(auth.authClient.signIn.magicLink).toHaveBeenCalledTimes(2);
    expect(auth.authClient.signIn.magicLink.mock.lastCall![0]).toMatchObject({ email: 'kim@example.com' });
    expect(screen.getByLabelText('Enter code')).toHaveValue('');
  });

  it('says a link did not work and keeps the code usable', async () => {
    renderSignIn();
    await sendLink();
    cleanup();
    renderSignIn('/signin?next=%2Fgames&magic=1&error=EXPIRED_TOKEN');

    expect(await screen.findByRole('alert')).toHaveTextContent('That link did not work.');
    expect(screen.getByRole('button', { name: 'Send a new link' })).toBeEnabled();
    enterCode('123456');
    expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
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
