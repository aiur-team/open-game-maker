import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  authClient: { signIn: { magicLink: vi.fn(), passkey: vi.fn() } },
  authErrorMessage: (_error: unknown, fallback: string) => fallback,
  getAuthCapabilities: vi.fn(async () => ({ providers: ['magic-link', 'passkey', 'google'] })),
  safeNext: (value: string | null, fallback: string) => value ?? fallback,
  useSession: vi.fn((): { data: object | null; isPending: boolean } => ({ data: null, isPending: false })),
}));
vi.mock('../../lib/api/auth', () => auth);

import { InviteSignIn } from './InviteSignIn';
import { SignInScreen } from './SignInScreen';

beforeEach(() => {
  auth.authClient.signIn.magicLink.mockResolvedValue({ data: { status: true }, error: null });
  auth.authClient.signIn.passkey.mockResolvedValue({ data: {}, error: null });
  vi.stubGlobal('PublicKeyCredential', { isConditionalMediationAvailable: async () => false });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const open = (next: string, more = '') =>
  render(
    <MemoryRouter initialEntries={[`/signin?next=${encodeURIComponent(next)}${more}`]}>
      <SignInScreen />
    </MemoryRouter>,
  );

// #3946: a friend has just opened an invitation, so the page says so instead of "Access is by invitation".
it.each([
  ['a room link', '/join/invite-1'],
  ['the short link of a room', '/castle-game/join/12bc34'],
  ['an emailed invite', '/welcome?invite=invite-1'],
])('welcomes a friend from %s and signs them in as the plain page does', async (_what, next) => {
  open(next);
  // Kevin, 2026-12-23: the heading says what the invite is for, and no role tag sits under it.
  expect(await screen.findByRole('heading', { name: 'You’re invited to play' })).toBeVisible();
  expect(screen.queryByText(/Access is by invitation/)).toBeNull();
  expect(screen.queryByText('Play')).toBeNull();
  expect(screen.queryByText('Make games')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Join with a passkey' }));
  await waitFor(() => expect(auth.authClient.signIn.passkey).toHaveBeenCalledExactlyOnceWith());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled());

  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'kim@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
  const callback = new URL(auth.authClient.signIn.magicLink.mock.calls[0]![0].callbackURL);
  expect(auth.authClient.signIn.magicLink.mock.calls[0]![0].email).toBe('kim@example.com');
  expect(callback.pathname).toBe('/signin');
  expect(Object.fromEntries(callback.searchParams)).toEqual({ next, magic: '1' });
});

// Each allow-list role gets its own words, so a maker or an admin knows what they were asked to do.
it.each([
  ['player', 'You’re invited to play'],
  ['maker', 'You’re invited to make games'],
  ['admin', 'You’re invited as an admin'],
] as const)('names the %s role in the heading', (role, words) => {
  render(<InviteSignIn role={role} email="" pending={null} error="" onEmail={vi.fn()} onSubmit={vi.fn()} />);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(words);
});

it.each([
  ['player', 'You’re invited to play'],
  ['maker', 'You’re invited to make games'],
  ['admin', 'You’re invited as an admin'],
])('welcomes somebody an admin invited as a %s, and keeps that in their sign-in link (#4009)', async (role, words) => {
  open('/games', `&invite=${role}`);
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(words);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'kim@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
  const callback = new URL(auth.authClient.signIn.magicLink.mock.calls[0]![0].callbackURL);
  expect(Object.fromEntries(callback.searchParams)).toEqual({ next: '/games', magic: '1', invite: role });
});

it('shows an admin’s invitation where somebody else is signed in or asked for a link before', async () => {
  localStorage.setItem('ogm.signinEmail', JSON.stringify({ email: 'kim@example.com', at: Date.now() }));
  auth.useSession.mockReturnValue({ data: { user: { id: 'u_other' } }, isPending: false });
  render(
    <MemoryRouter initialEntries={['/signin?invite=maker&next=%2Fgames']}>
      <Routes>
        <Route path="/signin" element={<SignInScreen />} />
        <Route path="/games" element={<p>Games</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByRole('heading', { name: 'You’re invited to make games' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Join with a passkey' }));
  expect(await screen.findByText('Games')).toBeVisible();
  auth.useSession.mockReset().mockReturnValue({ data: null, isPending: false });
});

it('says what went wrong and lets the friend try again', async () => {
  auth.authClient.signIn.magicLink.mockResolvedValueOnce({ data: null, error: { status: 500 } });
  open('/join/invite-1');
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'kim@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not start email sign-in.');
  expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled();
});

it('keeps the plain page for everybody else, and for signing in once more', async () => {
  open('/all');
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  cleanup();
  open('/all', '&invite=owner');
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  cleanup();
  open('/join/invite-1', '&reauth=1');
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
});
