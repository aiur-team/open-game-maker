import { useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';

import { GlassBoardButton, GlassBoardInput, GlassButton } from '../../components/glass';
import { refreshAssetPass } from '../../lib/api/asset-pass';
import { authClient, authErrorMessage } from '../../lib/api/auth';
import { forgetRefusals } from '../../lib/api/poll-access';
import '../../routes/signin/signin-board.css';
import { needsChatConfirmation } from './useChatConfirmation';
import './chat-signin.css';

function checkAccount(userId: string | undefined, viewerId: string) {
  if (userId !== viewerId)
    throw new Error('The signed-in account changed. Confirm with the account that wrote the message.');
}

/** What the missing sign-in refused. Some polled reads keep that as data (`denied`, or no job) instead of an error. */
function wasRefused({ state }: Query): boolean {
  const data = state.data as { denied?: boolean } | null | undefined;
  return needsChatConfirmation(state.error) || data === null || data?.denied === true;
}

/** The existing sign-in methods, scoped to the account that composed this message. */
export function ChatSignIn({
  viewerId,
  sends = false,
  endedFor,
  onFinish,
}: {
  viewerId: string;
  /** Confirming also sends the waiting message. */
  sends?: boolean;
  /** The address of a player whose sign-in ended: an ordinary sign-in, because there is none left to confirm. */
  endedFor?: string;
  onFinish(confirmed: boolean): void;
}) {
  const queryClient = useQueryClient();
  const codeId = useId();
  const heading = useId();
  const form = useRef<HTMLFormElement>(null);
  const mounted = useRef(true);
  const running = useRef(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fetchOptions = endedFor ? undefined : { headers: { 'x-ogm-expected-user-id': viewerId } };

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>(email ? 'input' : 'button')?.focus();
  }, [email]);

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      if (mounted.current) setError(authErrorMessage(caught, 'Could not confirm your sign-in.'));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function complete(userId: string | undefined) {
    checkAccount(userId, viewerId);
    if (!mounted.current) return;
    void refreshAssetPass();
    // The session stays the same, so nothing reloads what it was refused until now. The rest stays as it is: reading
    // the design again would restart the game behind the chat.
    forgetRefusals();
    void queryClient.invalidateQueries({ predicate: wasRefused });
    onFinish(true);
  }

  async function confirmedEmail() {
    const session = await authClient.getSession({ query: { disableCookieCache: true } });
    if (session.error) throw session.error;
    checkAccount(session.data?.user.id, viewerId);
    return session.data!.user.email;
  }

  const requestCode = () =>
    run(async () => {
      const to = endedFor ?? (await confirmedEmail());
      if (!mounted.current) return;
      // The existing sign-in email delivers a link and a code under the same rate limit.
      const result = await authClient.signIn.magicLink({ email: to, callbackURL: window.location.href, fetchOptions });
      if (result.error) throw result.error;
      if (mounted.current) {
        setEmail(to);
        setCode('');
      }
    });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email) return void requestCode();
    void run(async () => {
      const result = await authClient.signIn.emailOtp({ email, otp: code.replace(/\s/g, ''), fetchOptions });
      if (result.error) throw result.error;
      complete(result.data?.user.id);
    });
  }

  const passkey = () =>
    run(async () => {
      const result = await authClient.signIn.passkey({ fetchOptions });
      if (result.error) throw result.error;
      complete(result.data?.user.id);
    });

  return (
    <div className="g rim chat-signin" role="group" aria-labelledby={endedFor ? undefined : heading}>
      {/* SignIn.dc.html:31–38, reusing the board controls and stack inside the existing composer. */}
      <form className="si pane strong si-card chat-signin-form" ref={form} onSubmit={submit}>
        {!endedFor && <h3 id={heading}>Confirm your sign-in</h3>}
        <div className="si-stack">
          {email && (
            <>
              <p className="si-lead" role="status">
                Code sent to {email}.
              </p>
              <div className="field">
                <label htmlFor={codeId}>Enter code</label>
                <GlassBoardInput
                  id={codeId}
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </div>
            </>
          )}
          <GlassBoardButton className="btn go lg block" type="submit" disabled={busy}>
            {busy
              ? 'Please wait…'
              : !email
                ? 'Send sign-in code'
                : sends
                  ? 'Confirm and send'
                  : endedFor
                    ? 'Sign in'
                    : 'Confirm'}
          </GlassBoardButton>
        </div>
        {email && (
          <GlassButton tone="ghost" size="sm" block disabled={busy} onClick={() => void requestCode()}>
            Send a new code
          </GlassButton>
        )}
        {'PublicKeyCredential' in window && (
          <>
            <div className="si-or" aria-hidden="true">
              or
            </div>
            <GlassBoardButton className="btn lg block light" disabled={busy} onClick={() => void passkey()}>
              Use a passkey
            </GlassBoardButton>
          </>
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <GlassButton tone="ghost" size="sm" block disabled={busy} onClick={() => onFinish(false)}>
          Cancel
        </GlassButton>
      </form>
    </div>
  );
}
