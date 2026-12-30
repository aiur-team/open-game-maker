import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { useOptionalGameMenu } from '../../app/GameMenu';
import { GlassButton, GlassDialog } from '../../components/glass';
import { ChatSignIn } from '../../features/build-chat/ChatSignIn';
import { ApiError } from '../../lib/api/client';
import { useKeepsSession, useSignInEnded } from '../../lib/api/kept-session';
import { forgetRefusals } from '../../lib/api/poll-access';
import { useSession } from '../../lib/api/session';
import { askToast } from '../../lib/notify/slice';
import './sign-in-to-keep-saving.css';

export const SIGN_IN_TO_SAVE = 'Sign in to keep saving';

/**
 * The sign-in ended during play: says so once, and signs in over the paused game. `button` says it in the pause menu.
 * That button is gone once the player is signed in, so the focus then goes to the first of `menuButtons` that works.
 */
export function useSignInToKeepSaving(
  saves: boolean | undefined,
  menuButtons: readonly RefObject<HTMLButtonElement | null>[],
): { step: ReactNode; button: ReactNode } {
  const active = useKeepsSession() && saves === true;
  const ended = useSignInEnded() && active;
  const { open: paused, setOpen: setMenuOpen } = useOptionalGameMenu() ?? {};
  const [open, setOpen] = useState(false);
  const start = useCallback(() => {
    setMenuOpen?.(true);
    setOpen(true);
  }, [setMenuOpen]);
  useEffect(() => {
    if (!ended) setOpen(false);
    else if (!open && !paused) return askToast(SIGN_IN_TO_SAVE, [{ label: 'Sign in', choose: start }]);
  }, [ended, open, paused, start]);
  const focusMenu = () => menuButtons.find(({ current }) => current && !current.disabled)?.current?.focus();
  return {
    step: active && <SignInStep open={open && ended} onClose={() => setOpen(false)} focusMenu={focusMenu} />,
    button: ended && (
      <GlassButton block onClick={start}>
        Sign in
      </GlassButton>
    ),
  };
}

function SignInStep({ open, onClose, focusMenu }: { open: boolean; onClose(): void; focusMenu(): void }) {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const ended = useSignInEnded();

  // Signed in again, here or in another tab: ask again for what was refused in between.
  const wasEnded = useRef(false);
  useEffect(() => {
    if (wasEnded.current && !ended) {
      forgetRefusals();
      void queryClient.invalidateQueries({
        predicate: ({ state }) => state.error instanceof ApiError && state.error.status === 401,
      });
    }
    wasEnded.current = ended;
  }, [ended, queryClient]);

  if (!open || !session) return null;
  return (
    <GlassDialog
      title="Sign in"
      className="sign-in-step"
      backdropClassName="sign-in-step-scrim"
      gameOverlay
      onClose={onClose}
      returnFocus={(invoker) => {
        if (invoker?.isConnected && invoker !== document.body) invoker.focus();
        else focusMenu();
      }}
    >
      <ChatSignIn
        viewerId={session.user.id}
        endedFor={session.user.email}
        onFinish={(signedIn) => {
          if (!signedIn) onClose();
        }}
      />
    </GlassDialog>
  );
}
