import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { KeptSessionContext, type KeptSession } from '../../lib/api/kept-session';
import { Toasts } from '../../lib/notify';
import type { GameFrameController } from '../../features/editor/frame';
import { PlatformHud } from './PlatformHud';
import { SIGN_IN_TO_SAVE, useSignInToKeepSaving } from './SignInToKeepSaving';

const auth = vi.hoisted(() => ({ magicLink: vi.fn(), emailOtp: vi.fn() }));
vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<object>()),
  useSession: () => ({ data: null, isPending: false, error: null }),
  authClient: { signIn: { magicLink: auth.magicLink, emailOtp: auth.emailOtp } },
}));
vi.mock('../../lib/api/asset-pass', () => ({ refreshAssetPass: vi.fn(async () => undefined) }));

afterEach(cleanup);

const session = { user: { id: 'u1', email: 'player@example.test' }, session: { id: 's1' } } as KeptSession['session'];
const client = new QueryClient();
function Hud({ saves }: { saves: boolean }) {
  const { step, button } = useSignInToKeepSaving(saves, () => undefined);
  return (
    <>
      {step}
      {useGameMenu().open && <section aria-label="Paused">{button}</section>}
    </>
  );
}
const screenWith = (ended: boolean, saves = true) => (
  <QueryClientProvider client={client}>
    <KeptSessionContext value={{ session, ended, playing: true }}>
      <GameMenuProvider>
        <Hud saves={saves} />
        <Toasts playActions={false} />
      </GameMenuProvider>
    </KeptSessionContext>
  </QueryClientProvider>
);

it('signs in over the paused game, for the player who played', async () => {
  auth.magicLink.mockResolvedValue({ error: null });
  auth.emailOtp.mockResolvedValue({ error: null, data: { user: { id: 'u1' } } });
  const view = render(screenWith(false));
  expect(screen.queryByText(SIGN_IN_TO_SAVE)).toBeNull();

  view.rerender(screenWith(true));
  expect(screen.getAllByText(SIGN_IN_TO_SAVE).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByRole('region', { name: 'Paused', hidden: true })).toBeVisible();
  expect(screen.queryByText(SIGN_IN_TO_SAVE)).toBeNull();

  // There is no sign-in left to confirm, so the server must not be asked to compare with one.
  fireEvent.click(screen.getByRole('button', { name: 'Send sign-in code' }));
  await waitFor(() =>
    expect(auth.magicLink).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'player@example.test', fetchOptions: undefined }),
    ),
  );
  fireEvent.change(await screen.findByLabelText('Enter code'), { target: { value: '123 456' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(auth.emailOtp).toHaveBeenCalledWith(expect.objectContaining({ otp: '123456' })));

  view.rerender(screenWith(false));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(SIGN_IN_TO_SAVE)).toBeNull();
});

it('says it again when the player closes the sign-in, and nothing in a game without saves', () => {
  const view = render(screenWith(true));
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  // The pause menu says it instead of the message, which a controller could not reach from there.
  expect(screen.queryByText(SIGN_IN_TO_SAVE)).toBeNull();
  fireEvent.click(within(screen.getByRole('region', { name: 'Paused' })).getByRole('button', { name: 'Sign in' }));
  expect(screen.getByRole('button', { name: 'Send sign-in code' })).toBeVisible();
  view.rerender(screenWith(true, false));
  expect(screen.queryByText(SIGN_IN_TO_SAVE)).toBeNull();
});

it('leaves the keyboard on Resume after signing in from the pause menu', () => {
  const frame = {
    onEvent: () => () => undefined,
    onSaveLoadError: () => () => undefined,
    onSaveWrite: () => () => undefined,
    pause: vi.fn(),
    resume: vi.fn(),
    setSettings: vi.fn(),
    state: () => ({ bridgeState: 'ready', dropped: 0 }),
  } as unknown as GameFrameController;
  const onResume = vi.fn();
  const saveApi = {
    list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
    read: vi.fn(),
    write: vi.fn(),
  };
  const paused = (ended: boolean) => (
    <QueryClientProvider client={client}>
      <KeptSessionContext value={{ session, ended, playing: true }}>
        <PlatformHud
          {...{ build: 'published', frame, gameId: 'game', paused: true, saves: true, saveApi, onResume }}
          saveContext={{ branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' }}
          onLeave={vi.fn()}
          onRestart={vi.fn()}
          onEdit={vi.fn()}
        />
      </KeptSessionContext>
    </QueryClientProvider>
  );
  const view = render(paused(true));
  const signIn = screen.getByRole('button', { name: 'Sign in' });
  signIn.focus();
  fireEvent.click(signIn);
  expect(screen.getByRole('dialog', { name: 'Sign in' })).toContainElement(document.activeElement as HTMLElement);

  view.rerender(paused(false));
  expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(onResume).toHaveBeenCalledOnce();
});
