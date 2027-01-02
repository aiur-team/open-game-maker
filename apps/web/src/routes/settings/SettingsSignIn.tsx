import { useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassRow } from '../../components/glass';
import { authClient, authErrorMessage, getAuthCapabilities } from '../../lib/api/auth';

export function SettingsSignIn({ email, userId }: { email: string; userId: string }) {
  // The preview can use existing passkeys for sign-in. Enrollment stays on the app origin.
  const canEnroll = import.meta.env.VITE_WEB_PREVIEW !== '1' && 'PublicKeyCredential' in window;
  const methods = useQuery({ queryKey: ['auth-providers'], queryFn: getAuthCapabilities, enabled: canEnroll });
  const passkeys = useQuery({
    queryKey: ['account-passkeys', userId],
    queryFn: async ({ signal }) => {
      const { data, error } = await authClient.passkey.listUserPasskeys({ fetchOptions: { signal } });
      if (error) throw error;
      // A cookie can change in another tab before this tab's session refreshes.
      return data.filter((key) => key.userId === userId).map(({ id, name }) => ({ id, name }));
    },
    retry: false,
  });
  const { addPasskey, saving, error, needsSignIn } = usePasskeyRegistration(userId, passkeys.refetch);
  const status = passkeys.error && 'status' in passkeys.error ? passkeys.error.status : null;
  const showAdd = canEnroll && status !== 401 && status !== 403 && methods.data?.providers.includes('passkey');
  const keys = passkeys.data ?? [];
  const listStatus = passkeys.isPending
    ? 'Loading…'
    : passkeys.isError
      ? keys.length
        ? 'Could not refresh passkeys.'
        : 'Could not load passkeys.'
      : keys.length
        ? null
        : 'No passkeys yet';

  return (
    <section className="account-sec" aria-labelledby="account-sign-in">
      <h2 className="settings-cap" id="account-sign-in">
        Sign-in
      </h2>
      <GlassRow>
        <span className="settings-icon" aria-hidden="true">
          <Icon name="passkey" />
        </span>
        <div className="account-grow" aria-live="polite">
          <div className="account-t">Passkeys</div>
          <div className="account-s">
            {saving
              ? 'Adding…'
              : (listStatus ??
                keys.map(({ id, name }, index) => (
                  <Fragment key={id}>
                    {index > 0 && ', '}
                    <span>{name?.trim() || 'Passkey'}</span>
                  </Fragment>
                )))}
          </div>
        </div>
        {showAdd && !passkeys.isPending && (
          <GlassButton
            material="canvas"
            size="sm"
            tone="ghost"
            labelStyle="display"
            aria-label="Add a passkey"
            disabled={saving}
            onClick={addPasskey}
          >
            Add
          </GlassButton>
        )}
      </GlassRow>
      <GlassRow>
        <span className="settings-icon" aria-hidden="true">
          <Icon name="mail" />
        </span>
        <div className="account-grow">
          <div className="account-t">Email link</div>
          <div className="account-s">{email}</div>
        </div>
      </GlassRow>
      {error && <small role="alert">{error}</small>}
      {needsSignIn && (
        <small role="alert">
          <Link to="/signin?next=%2Fsettings%2Faccount&reauth=1">Sign in again</Link> to add a passkey.
        </small>
      )}
    </section>
  );
}

function usePasskeyRegistration(userId: string, refresh: () => Promise<unknown>) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function addPasskey() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError('');
    setNeedsSignIn(false);
    try {
      const result = await authClient.passkey.addPasskey({
        context: userId,
        fetchOptions: { signal: controller.signal, headers: { 'x-ogm-expected-user-id': userId } },
      });
      if (controller.signal.aborted) return;
      if (result.error && 'code' in result.error && result.error.code === 'SESSION_NOT_FRESH') {
        setNeedsSignIn(true);
        return;
      }
      if (result.error) throw result.error;
      await refresh();
    } catch (caught) {
      if (!controller.signal.aborted) setError(authErrorMessage(caught, 'Could not add the passkey.'));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return { addPasskey, saving, error, needsSignIn };
}
