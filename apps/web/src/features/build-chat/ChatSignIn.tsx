import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';

import { GlassBoardButton, GlassBoardInput, GlassButton } from '../../components/glass';
import { refreshAssetPass } from '../../lib/api/asset-pass';
import { authClient, authErrorMessage } from '../../lib/api/auth';
import '../../routes/signin/signin-board.css';
import './chat-signin.css';

function checkAccount(userId: string | undefined, viewerId: string) {
  if (userId !== viewerId)
    throw new Error('The signed-in account changed. Confirm with the account that wrote the message.');
}

/** The existing sign-in methods, scoped to the account that composed this message. */
export function ChatSignIn({ viewerId, onFinish }: { viewerId: string; onFinish(confirmed: boolean): void }) {
  const codeId = useId();
  const heading = useId();
  const form = useRef<HTMLFormElement>(null);
  const mounted = useRef(true);
  const running = useRef(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fetchOptions = { headers: { 'x-ogm-expected-user-id': viewerId } };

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
    onFinish(true);
  }

  const requestCode = () =>
    run(async () => {
      const session = await authClient.getSession({ query: { disableCookieCache: true } });
      if (session.error) throw session.error;
      checkAccount(session.data?.user.id, viewerId);
      if (!mounted.current) return;
      const to = session.data!.user.email;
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
    <div className="g rim chat-signin" role="group" aria-labelledby={heading}>
      {/* SignIn.dc.html:31–38, reusing the board controls and stack inside the existing composer. */}
      <form className="si pane strong si-card chat-signin-form" ref={form} onSubmit={submit}>
        <h3 id={heading}>Confirm your sign-in</h3>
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
            {busy ? 'Please wait…' : email ? 'Confirm and send' : 'Send sign-in code'}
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
