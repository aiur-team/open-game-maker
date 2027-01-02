import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { GlassBoardButton, GlassBoardInput } from '../../components/glass';
import { isInvitePath } from '../../features/room/invite-reference';
import { refreshAssetPass } from '../../lib/api/asset-pass';
import { authClient, authErrorMessage, getAuthCapabilities, safeNext, useSession } from '../../lib/api/auth';
import { CheckEmail, readSentEmail, storeSentEmail } from './CheckEmail';
import { InviteSignIn, inviteRole } from './InviteSignIn';
import { PasskeyOffer } from './PasskeyOffer';
import './signin.css';
import './signin-board.css';

type Method = 'magic-link' | 'passkey' | 'google';

export function SignInScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Google callbacks belong to the production origin. Preview magic links, codes and passkeys use this page's origin.
  const preview = import.meta.env.VITE_WEB_PREVIEW === '1';
  const next = safeNext(params.get('next'), '/all');
  const invitedAs = inviteRole(params.get('invite'));
  const fromInvite = invitedAs !== null || isInvitePath(next) || next.startsWith('/welcome');
  const magicCompleted = params.get('magic') === '1' && !params.has('error');
  const reauth = params.get('reauth') === '1';
  // An admin's invitation is for somebody new, so whoever is signed in here is somebody else (#4009).
  const signsInAnyway = reauth || invitedAs !== null;
  // An expired email link also returns with `error`, but with `magic=1`.
  const googleFailed = params.has('error') && params.get('magic') !== '1';
  const { data: session, isPending } = useSession();
  // Coming back from the mail app asks who is signed in again. That must not take the typed digits away (#3912).
  const answered = useRef(false);
  if (!isPending) answered.current = true;
  const sessionPending = isPending && !answered.current;
  const [email, setEmail] = useState('');
  // Null until the API says which methods it has; the email form is the fallback while Google is off.
  const [googleAvailable, setGoogleAvailable] = useState<boolean | null>(preview ? false : null);
  const [passkeyAvailable, setPasskeyAvailable] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Method | null>(null);
  const [sentTo, setSentTo] = useState(() => (invitedAs && !params.has('magic') ? null : readSentEmail()));
  const [error, setError] = useState('');
  const mounted = useRef(true);
  // The session can refresh before the code step has moved on, which must not skip the link's passkey offer.
  const codeSigningIn = useRef(false);
  // Media on the next screen reads from the asset origin with the new session's pass (#3305).
  const finish = useCallback(
    () => void refreshAssetPass().finally(() => navigate(next, { replace: true })),
    [navigate, next],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (preview) return;
    let current = true;
    void getAuthCapabilities().then(
      ({ providers }) => {
        if (current) setGoogleAvailable(providers.includes('google'));
      },
      () => {
        if (current) setGoogleAvailable(false);
      },
    );
    return () => {
      current = false;
    };
  }, [preview]);

  useEffect(() => {
    if (!('PublicKeyCredential' in window)) {
      setPasskeyAvailable(false);
      return;
    }
    let current = true;
    setPasskeyAvailable(true);
    // Passkey autofill hangs off the email field, which only the fallback form has.
    if (fromInvite || sessionPending || session || googleAvailable !== false) return () => undefined;
    const conditional = PublicKeyCredential.isConditionalMediationAvailable;
    if (!conditional) return () => undefined;
    void conditional.call(PublicKeyCredential).then(async (available) => {
      if (!current || !available) return;
      await authClient.signIn.passkey({ autoFill: true });
    });
    return () => {
      current = false;
    };
  }, [fromInvite, googleAvailable, session, sessionPending]);

  useEffect(() => {
    if (!sessionPending && session && !magicCompleted && !signsInAnyway && !codeSigningIn.current) finish();
  }, [finish, magicCompleted, signsInAnyway, session, sessionPending]);

  useEffect(() => {
    if (!sessionPending && session && magicCompleted && (preview || passkeyAvailable === false)) finish();
  }, [finish, magicCompleted, passkeyAvailable, preview, session, sessionPending]);

  // A signed-in visit ends the wait, however it happened: the link, the code or a passkey.
  useEffect(() => {
    if (session && (!signsInAnyway || magicCompleted)) storeSentEmail(null);
  }, [magicCompleted, signsInAnyway, session]);

  if (sessionPending || (session && !signsInAnyway && (!magicCompleted || passkeyAvailable === null))) return null;
  /* Previews use the app's passkeys; enrolment stays on the app itself. */
  if (session && magicCompleted && passkeyAvailable && !preview) return <PasskeyOffer onDone={finish} />;
  if (session && magicCompleted) return null;
  if (googleAvailable === null) return null;

  async function run(method: Method, action: () => Promise<{ error: unknown }>) {
    setPending(method);
    setError('');
    try {
      const result = await action();
      if (result.error) throw result.error;
    } catch (caught) {
      if (!mounted.current) return;
      setError(authErrorMessage(caught, `Could not start ${methodLabel(method)} sign-in.`));
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  async function requestLink(to: string) {
    const back = { next, magic: '1', ...(reauth ? { reauth: '1' } : {}), ...(invitedAs ? { invite: invitedAs } : {}) };
    const callback = new URL(`/signin?${new URLSearchParams(back)}`, window.location.origin);
    const result = await authClient.signIn.magicLink({ email: to, callbackURL: callback.href });
    if (!result.error) storeSentEmail(to);
    if (!result.error && mounted.current) setSentTo(to);
    return result;
  }

  function sendMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run('magic-link', () => requestLink(email));
  }

  // Like the link: same destination, same passkey offer. The code step stays up until the refreshed session arrives.
  function completeCode() {
    const search = new URLSearchParams({ next, magic: '1', ...(reauth ? { reauth: '1' } : {}) });
    void navigate(`/signin?${search}`, { replace: true });
  }

  if (sentTo) {
    return (
      <CheckEmail
        email={sentTo}
        linkFailed={params.has('error') && params.get('magic') === '1'}
        onResend={() => requestLink(sentTo)}
        onSigningIn={(busy) => (codeSigningIn.current = busy)}
        onSignedIn={completeCode}
        onChangeEmail={() => {
          storeSentEmail(null);
          setSentTo(null);
        }}
      />
    );
  }

  const signInWithPasskey = () =>
    void run('passkey', async () => {
      const result = await authClient.signIn.passkey();
      if (signsInAnyway && !result.error) finish();
      return result;
    });
  const passkeyChoice = passkeyAvailable && (
    <>
      <div className="si-or" aria-hidden="true">
        or
      </div>
      <GlassBoardButton
        className="btn lg block light"
        type="button"
        disabled={pending !== null}
        onClick={signInWithPasskey}
      >
        {pending === 'passkey' ? 'Opening passkey…' : 'Use a passkey'}
      </GlassBoardButton>
    </>
  );
  const errorMessage = error || (googleFailed ? 'Could not sign in with Google.' : '');
  const errorAlert = errorMessage && (
    <p className="auth-error" role="alert">
      {errorMessage}
    </p>
  );

  if (fromInvite && !reauth) {
    return (
      <InviteSignIn
        role={invitedAs ?? 'player'}
        email={email}
        pending={pending}
        error={errorMessage}
        onEmail={setEmail}
        onSubmit={sendMagicLink}
        onPasskey={passkeyAvailable ? signInWithPasskey : undefined}
      />
    );
  }

  // SignIn.dc.html:27-40: the default theme is this board; Sunrise and Prism swap its tokens (signin-board.css).
  if (googleAvailable && !fromInvite && !reauth) {
    const errorCallback = new URL('/signin', window.location.origin);
    errorCallback.searchParams.set('next', next);
    return (
      <main className="g rim si">
        <div className="pane strong si-card">
          <h1>Sign in</h1>
          <p className="si-lead">Access is by invitation. Request access.</p>
          <div className="si-stack">
            <GlassBoardButton
              className="btn go lg block"
              type="button"
              disabled={pending !== null}
              onClick={() =>
                void run('google', () =>
                  authClient.signIn.social({
                    provider: 'google',
                    callbackURL: new URL(next, window.location.origin).href,
                    errorCallbackURL: errorCallback.href,
                  }),
                )
              }
            >
              {pending === 'google' ? 'Opening Google…' : 'Continue with Google'}
            </GlassBoardButton>
          </div>
          {passkeyChoice}
          {errorAlert}
        </div>
      </main>
    );
  }

  return (
    <main className="g rim si">
      <form className="pane strong si-card" onSubmit={sendMagicLink}>
        <h1>Sign in</h1>
        <p className="si-lead">Access is by invitation. Request access.</p>
        <div className="si-stack">
          <div className="field">
            <label htmlFor="signin-email">Email</label>
            <GlassBoardInput
              id="signin-email"
              autoComplete={fromInvite ? 'email' : 'email webauthn'}
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <GlassBoardButton className="btn go lg block" disabled={pending !== null} type="submit">
            {pending === 'magic-link' ? 'Sending…' : 'Send sign-in link'}
          </GlassBoardButton>
        </div>
        {passkeyChoice}
        {errorAlert}
      </form>
    </main>
  );
}

function methodLabel(method: Method): string {
  if (method === 'magic-link') return 'email';
  return method;
}
