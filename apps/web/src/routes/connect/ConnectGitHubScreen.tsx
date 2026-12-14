import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import {
  connectGitHubInstallation,
  getGitHubStatus,
  gitHubInstallUrl,
  readGitHubInstallState,
  safeNext,
  useSession,
} from '../../lib/api/auth';
import { GlassButton, GlassPane } from '../../components/glass/Glass';
import { GlassOption } from '../../components/glass/GlassMedia';
import { useRepoVisibilityPreference } from '../../features/settings/useRepoVisibilityPreference';
import './connect.css';

type Status = { kind: 'loading' | 'disconnected' | 'error' } | { kind: 'connected'; login?: string };

export function ConnectGitHubScreen() {
  const userId = useSession().data?.user.id;
  return userId ? <GitHubConnection key={userId} userId={userId} /> : null;
}

function GitHubConnection({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'), '/all');
  // GitHub's install redirect: the new `installation_id`, the OAuth `code` proving this creator authorized it, and
  // our `state` (nonce and next).
  const [callback] = useState(() => ({
    installationId: params.get('installation_id'),
    code: params.get('code'),
    state: params.get('state'),
  }));
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const { visibility, chooseVisibility, visibilityError } = useRepoVisibilityPreference();
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);

  const loadStatus = useCallback(async () => {
    setStatus({ kind: 'loading' });
    try {
      const account = await getGitHubStatus();
      if (mounted.current) {
        setStatus(account.connected ? { kind: 'connected', login: account.login } : { kind: 'disconnected' });
      }
    } catch {
      if (mounted.current) setStatus({ kind: 'error' });
    }
  }, []);

  const finishInstall = useCallback(async (id: string, code: string | null, userId: string) => {
    setStatus({ kind: 'loading' });
    // A callback without a code means the App did not request user authorization, so ownership cannot be proven.
    if (code === null) {
      setError('Could not connect GitHub.');
      setStatus({ kind: 'disconnected' });
      return;
    }
    try {
      const account = await connectGitHubInstallation(id, code, userId);
      if (mounted.current) setStatus({ kind: 'connected', login: account.login });
    } catch {
      if (!mounted.current) return;
      setError('Could not connect GitHub.');
      setStatus({ kind: 'disconnected' });
    }
  }, []);

  /* Runs once even when StrictMode replays the effect: the install state is single use. */
  const started = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      if (callback.state !== null) {
        // GitHub came back (an org install awaiting approval brings no installation_id). Drop the one-shot
        // callback parameters so a reload never replays them.
        const returnedNext = readGitHubInstallState(callback.state, userId);
        navigate(`/connect/github?next=${encodeURIComponent(safeNext(returnedNext, '/all'))}`, { replace: true });
        void (callback.installationId && returnedNext !== null
          ? finishInstall(callback.installationId, callback.code, userId)
          : loadStatus());
      } else {
        void loadStatus();
      }
    }
    return () => {
      mounted.current = false;
    };
  }, [callback, finishInstall, loadStatus, navigate, userId]);

  // Back from GitHub restores this page from the back/forward cache with the button still disabled.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setLinking(false);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  function connect() {
    setError('');
    const url = gitHubInstallUrl(next, userId);
    if (!url) {
      setError('Could not connect GitHub.');
      return;
    }
    setLinking(true);
    window.location.assign(url);
  }

  return (
    <main
      className="auth-screen connect-screen"
      onKeyDown={(event) => {
        // Preserve native Enter activation before spatial navigation handles the key.
        if (event.key === 'Enter') event.stopPropagation();
      }}
    >
      <GlassPane strong className="auth-card connect-card">
        <h1>Connect GitHub</h1>

        {status.kind === 'loading' && <p role="status">Checking your connection…</p>}
        {status.kind === 'error' && (
          <div className="connect-stack">
            <p className="auth-error" role="alert">
              We could not check your GitHub connection.
            </p>
            <GlassButton size="lg" block onClick={() => void loadStatus()}>
              Try again
            </GlassButton>
          </div>
        )}
        {status.kind === 'disconnected' && (
          <GlassButton tone="go" size="lg" block disabled={linking} onClick={connect}>
            {linking ? 'Opening GitHub…' : 'Connect GitHub'}
          </GlassButton>
        )}
        {status.kind === 'connected' && (
          <div className="connect-stack">
            <p className="github-connected">
              Connected as <strong>@{status.login ?? 'GitHub user'}</strong>
            </p>
            <fieldset className="visibility-options">
              <legend>Default game visibility</legend>
              <GlassOption
                label="Public"
                icon={null}
                accent="info"
                selected={visibility === 'public'}
                onClick={() => chooseVisibility('public')}
              />
              <GlassOption
                label="Private"
                icon={null}
                accent="info"
                selected={visibility === 'private'}
                onClick={() => chooseVisibility('private')}
              />
            </fieldset>
            {visibilityError && (
              <p className="auth-error" role="alert">
                {visibilityError}
              </p>
            )}
            <GlassButton tone="go" size="lg" block onClick={() => navigate(next, { replace: true })}>
              Continue
            </GlassButton>
          </div>
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
      </GlassPane>
    </main>
  );
}
