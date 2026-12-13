import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { GlassButton, GlassInput, GlassPane } from '../../components/glass/Glass';
import { GlassField } from '../../components/glass/GlassForms';
import { authClient, authErrorMessage, getAuthCapabilities, safeNext, useSession } from '../../lib/api/auth';
import { PasskeyOffer } from './PasskeyOffer';
import './signin.css';

type Method = 'magic-link' | 'passkey' | 'google';

export function SignInScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Google callbacks and passkeys belong to the production origin. Preview magic links use this page's origin.
  const preview = import.meta.env.VITE_WEB_PREVIEW === '1';
  const next = safeNext(params.get('next'), '/all');
  const fromInvite = next.startsWith('/join/') || next.startsWith('/welcome');
  const magicCompleted = params.get('magic') === '1' && !params.has('error');
  const reauth = params.get('reauth') === '1';
  const switchAccount = params.get('switch-account') === '1';
  // An expired invite link also returns here with `error`, but with `magic=1`.
  const googleFailed = params.has('error') && params.get('magic') !== '1';
  const { data: session, isPending: sessionPending } = useSession();
  const [email, setEmail] = useState('');
  // Null until the API says which methods it has; the email form is the fallback while Google is off.
  const [googleAvailable, setGoogleAvailable] = useState<boolean | null>(preview ? false : null);
  const [passkeyAvailable, setPasskeyAvailable] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Method | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const finish = useCallback(() => navigate(next, { replace: true }), [navigate, next]);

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
    if (preview || !('PublicKeyCredential' in window)) {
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
  }, [fromInvite, googleAvailable, preview, session, sessionPending]);

  useEffect(() => {
    if (!sessionPending && session && !magicCompleted && !reauth) finish();
  }, [finish, magicCompleted, reauth, session, sessionPending]);

  useEffect(() => {
    if (!sessionPending && session && magicCompleted && passkeyAvailable === false) finish();
  }, [finish, magicCompleted, passkeyAvailable, session, sessionPending]);

  if (sessionPending || (session && !reauth && (!magicCompleted || passkeyAvailable === null))) return null;
  if (session && magicCompleted && passkeyAvailable) return <PasskeyOffer onDone={finish} />;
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

  async function sendMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const callback = new URL('/signin', window.location.origin);
    callback.searchParams.set('next', next);
    callback.searchParams.set('magic', '1');
    if (reauth) callback.searchParams.set('reauth', '1');
    const submittedEmail = email;
    await run('magic-link', async () => {
      const result = await authClient.signIn.magicLink({ email: submittedEmail, callbackURL: callback.href });
      if (!result.error && mounted.current) setSentTo(submittedEmail);
      return result;
    });
  }

  if (sentTo) {
    return (
      <main className="auth-screen signin-screen">
        <GlassPane strong className="auth-card">
          <div role="status">
            <h1>Check your email</h1>
            <p>Open the sign-in link we sent to {sentTo}.</p>
          </div>
          <GlassButton tone="ghost" size="sm" block onClick={() => setSentTo(null)}>
            Use another email
          </GlassButton>
        </GlassPane>
      </main>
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
    if (switchAccount) errorCallback.searchParams.set('switch-account', '1');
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
                    callbackURL: next,
                    errorCallbackURL: `${errorCallback.pathname}${errorCallback.search}`,
                    ...(switchAccount ? { additionalParams: { prompt: 'select_account' } } : {}),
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
        <form className="signin-form" onSubmit={(event) => void sendMagicLink(event)}>
          <GlassField id="signin-email" label="Email">
            <GlassInput
              id="signin-email"
              autoComplete={fromInvite || preview ? 'email' : 'email webauthn'}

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
