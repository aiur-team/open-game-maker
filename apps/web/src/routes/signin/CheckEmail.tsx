import { useState, type FormEvent } from 'react';

import { GlassButton, GlassInput, GlassPane } from '../../components/glass/Glass';
import { GlassField } from '../../components/glass/GlassForms';
import { authClient, authErrorMessage } from '../../lib/api/auth';

// iOS can reload a home-screen app while the player reads the code in Mail, so the code step outlives the page (#2948).
const STORE_KEY = 'ogm.signinEmail';
const CODE_TTL_MS = 15 * 60 * 1000;

export function readSentEmail(): string | null {
  try {
    const sent = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { email?: unknown; at?: unknown } | null;
    if (typeof sent?.email !== 'string' || typeof sent.at !== 'number') return null;
    return Date.now() - sent.at < CODE_TTL_MS ? sent.email : null;
  } catch {
    return null;
  }
}

export function storeSentEmail(email: string | null): void {
  try {
    if (email === null) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify({ email, at: Date.now() }));
  } catch {
    // Private storage can refuse writes; the code step then lasts as long as the page does.
  }
}

const CODE_ERRORS: Record<string, string> = {
  INVALID_OTP: 'That code is not right.',
  OTP_EXPIRED: 'That code has expired. Send a new link.',
  TOO_MANY_ATTEMPTS: 'Too many tries. Send a new link.',
};

// These leave no code to retype, so the screen offers another email.
const SPENT = new Set(['OTP_EXPIRED', 'TOO_MANY_ATTEMPTS']);

export function CheckEmail({
  email,
  linkFailed,
  onResend,
  onSigningIn,
  onSignedIn,
  onChangeEmail,
}: {
  email: string;
  linkFailed: boolean;
  onResend: () => Promise<{ error: unknown }>;
  onSigningIn: (busy: boolean) => void;
  onSignedIn: () => void;
  onChangeEmail: () => void;
}) {
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(linkFailed ? 'That link did not work. Enter the code, or send a new link.' : '');
  const [spent, setSpent] = useState(linkFailed);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    onSigningIn(true);
    try {
      const result = await authClient.signIn.emailOtp({ email, otp: code.replace(/\s/g, '') });
      if (result.error) throw result.error;
      onSignedIn();
    } catch (caught) {
      const reason = (caught as { code?: string }).code ?? '';
      const known = CODE_ERRORS[reason];
      setSpent(SPENT.has(reason));
      setError(known ?? authErrorMessage(caught, 'Could not sign in with that code.'));
      setPending(false);
      onSigningIn(false);
    }
  }

  async function resend() {
    setPending(true);
    try {
      const result = await onResend();
      if (result.error) throw result.error;
      setCode('');
      setError('');
      setSpent(false);
    } catch (caught) {
      setError(authErrorMessage(caught, 'Could not send a new link.'));
    }
    setPending(false);
  }

  return (
    <main className="auth-screen signin-screen">
      <GlassPane strong className="auth-card">
        <div role="status">
          <h1>Check your email</h1>
          <p>Open the sign-in link we sent to {email}, or enter its code here.</p>
        </div>
        <div className="signin-form">
          <form className="signin-form" onSubmit={(event) => void signIn(event)}>
            <GlassField id="signin-code" label="Enter code">
              <GlassInput
                id="signin-code"
                autoComplete="one-time-code"
                inputMode="numeric"
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </GlassField>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <GlassButton tone="go" size="lg" block disabled={pending} type="submit">
              {pending ? 'Signing in…' : 'Sign in'}
            </GlassButton>
          </form>
          {spent && (
            <GlassButton tone="light" size="lg" block disabled={pending} onClick={() => void resend()}>
              Send a new link
            </GlassButton>
          )}
          <GlassButton tone="ghost" size="sm" block onClick={onChangeEmail}>
            Use another email
          </GlassButton>
        </div>
      </GlassPane>
    </main>
  );
}
