import { useEffect, useRef, useState } from 'react';

import { GlassButton, GlassPane } from '../../components/glass/Glass';
import { authClient, authErrorMessage } from '../../lib/api/auth';

export function PasskeyOffer({ onDone }: { onDone: () => void }) {
  const passkeys = authClient.useListPasskeys();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const registrationRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      registrationRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (passkeys.data && passkeys.data.length > 0) onDone();
  }, [onDone, passkeys.data]);

  async function addPasskey() {
    if (registrationRequest.current) return;
    const controller = new AbortController();
    registrationRequest.current = controller;
    setSaving(true);
    setError('');
    try {
      const result = await authClient.passkey.addPasskey({ fetchOptions: { signal: controller.signal } });
      if (result.error) throw result.error;
      if (mounted.current) onDone();
    } catch (caught) {
      if (!mounted.current || controller.signal.aborted) return;
      setError(withEmailFallback(authErrorMessage(caught, 'Could not add the passkey.')));
    } finally {
      if (registrationRequest.current === controller) registrationRequest.current = null;
      if (mounted.current) setSaving(false);
    }
  }

  if (passkeys.isPending || (passkeys.data?.length ?? 0) > 0) return null;
  return (
    <main className="auth-screen signin-screen">
      <GlassPane strong className="auth-card passkey-offer">
        <h1>Make next time easier</h1>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <GlassButton
          tone="go"
          size="lg"
          block

          disabled={saving}
          onClick={() => void addPasskey()}
        >
          {saving ? 'Adding…' : 'Add a passkey'}
        </GlassButton>
        <GlassButton tone="ghost" size="sm" block disabled={saving} onClick={onDone}>
          Not now
        </GlassButton>
      </GlassPane>
    </main>
  );
}

function withEmailFallback(message: string): string {
  const detail = /[.!?]$/.test(message) ? message : `${message}.`;
  return `${detail} You can still sign in with an email link.`;
}
