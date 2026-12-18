import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { GlassButton, GlassInput, GlassPane } from '../../components/glass/Glass';
import { GlassField } from '../../components/glass/GlassForms';
import { refreshAssetPass } from '../../lib/api/asset-pass';
import { authClient, authErrorMessage, getAuthCapabilities, safeNext, useSession } from '../../lib/api/auth';
import { CheckEmail, readSentEmail, storeSentEmail } from './CheckEmail';
import { PasskeyOffer } from './PasskeyOffer';
import './signin.css';

type Method = 'magic-link' | 'passkey' | 'google';

export function SignInScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Google callbacks belong to the production origin. Preview magic links, codes and passkeys use this page's origin.
  const preview = import.meta.env.VITE_WEB_PREVIEW === '1';
  const next = safeNext(params.get('next'), '/all');
  const fromInvite = next.startsWith('/join/') || next.startsWith('/welcome');
  const magicCompleted = params.get('magic') === '1' && !params.has('error');
  const reauth = params.get('reauth') === '1';
  // An expired invite link also returns here with `error`, but with `magic=1`.
  const googleFailed = params.has('error') && params.get('magic') !== '1';
  const { data: session, isPending: sessionPending } = useSession();
  const [email, setEmail] = useState('');
  // Null until the API says which methods it has; the email form is the fallback while Google is off.
  const [googleAvailable, setGoogleAvailable] = useState<boolean | null>(preview ? false : null);
  const [passkeyAvailable, setPasskeyAvailable] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Method | null>(null);
  const [sentTo, setSentTo] = useState(readSentEmail);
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
    if (!sessionPending && session && !magicCompleted && !reauth && !codeSigningIn.current) finish();
  }, [finish, magicCompleted, reauth, session, sessionPending]);

  useEffect(() => {
    if (!sessionPending && session && magicCompleted && (preview || passkeyAvailable === false)) finish();
  }, [finish, magicCompleted, passkeyAvailable, preview, session, sessionPending]);

  // A signed-in visit ends the wait, however it happened: the link, the code or a passkey.
  useEffect(() => {
    if (session && (!reauth || magicCompleted)) storeSentEmail(null);
  }, [magicCompleted, reauth, session]);

  if (sessionPending || (session && !reauth && (!magicCompleted || passkeyAvailable === null))) return null;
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
    const callback = new URL('/signin', window.location.origin);
    callback.searchParams.set('next', next);
    callback.searchParams.set('magic', '1');
    if (reauth) callback.searchParams.set('reauth', '1');
    const result = await authClient.signIn.magicLink({ email: to, callbackURL: callback.href });
    if (!result.error) storeSentEmail(to);
    if (!result.error && mounted.current) setSentTo(to);
    return result;
  }

  function sendMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run('magic-link', () => requestLink(email));
  }

  // A typed code finishes exactly like the link: same destination, same passkey offer.
  // The code step stays up until the refreshed session arrives, so the email form does not flash back.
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

  const passkeyButton = passkeyAvailable && (
    <GlassButton
      tone="light"
      size="lg"
      block
      disabled={pending !== null}
      onClick={() =>
        void run('passkey', async () => {
          const result = await authClient.signIn.passkey();
          if (reauth && !result.error) finish();
          return result;
        })
      }
    >
      {pending === 'passkey' ? 'Opening passkey…' : 'Use a passkey'}
    </GlassButton>
  );
  const errorMessage = error || (googleFailed ? 'Could not sign in with Google.' : '');
  const errorAlert = errorMessage && (
    <p className="auth-error" role="alert">
      {errorMessage}
    </p>
  );

  if (googleAvailable && !fromInvite && !reauth) {
    const errorCallback = new URL('/signin', window.location.origin);
    errorCallback.searchParams.set('next', next);
    return (
      <main className="auth-screen signin-screen">
        <GlassPane strong className="auth-card">
          <h1>Sign in</h1>
          <p>Access is by invitation. Request access.</p>
          <div className="auth-methods">
            <GlassButton
              tone="go"
              size="lg"
              block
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
            </GlassButton>
          </div>
          {passkeyButton && (
            <>
              <div className="auth-divider" aria-hidden="true">
                <span>or</span>
              </div>
              <div className="auth-methods">{passkeyButton}</div>
            </>
          )}
          {errorAlert}
        </GlassPane>
      </main>
    );
  }

  return (
    <main className="auth-screen signin-screen">
      <GlassPane strong className="auth-card">
        <h1>Sign in</h1>
        <p>Access is by invitation. Request access.</p>
        <form className="signin-form" onSubmit={sendMagicLink}>
          <GlassField id="signin-email" label="Email">
            <GlassInput
              id="signin-email"
              autoComplete={fromInvite ? 'email' : 'email webauthn'}
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </GlassField>
          <GlassButton tone="go" size="lg" block disabled={pending !== null} type="submit">
            {pending === 'magic-link' ? 'Sending…' : 'Send sign-in link'}
          </GlassButton>
        </form>
        {passkeyButton && (
          <>
            <div className="auth-divider" aria-hidden="true">
              <span>or</span>
            </div>
            <div className="auth-methods">{passkeyButton}</div>
          </>
        )}
        {errorAlert}
      </GlassPane>
    </main>
  );
}

function methodLabel(method: Method): string {
  if (method === 'magic-link') return 'email';
  return method;
}
