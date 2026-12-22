import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import {
  connectGitHubInstallation,
  getGitHubStatus,
  GITHUB_UNAVAILABLE,
  gitHubInstallUrl,
  readGitHubInstallState,
  safeNext,
  type GitHubStatus,
  useSession,
} from '../../lib/api/auth';
import { ApiError } from '../../lib/api/client';
import { GlassButton, GlassPane } from '../../components/glass/Glass';
import { GlassOption } from '../../components/glass/GlassMedia';
import { useRepoVisibilityPreference } from '../../features/settings/useRepoVisibilityPreference';
import './connect.css';

type Status =
  { kind: 'loading' | 'disconnected' | 'unavailable' | 'error' } | { kind: 'connected' | 'updated'; login?: string };

const NOT_CONFIRMED = 'GitHub did not confirm that this account is yours. Connect GitHub again.';
/** Why the API refused the account GitHub sent back, and what to do about it. */
const REFUSALS: Record<string, string> = {
  github_installation_in_use:
    'This GitHub account is connected to another Open Game Maker account. Sign in with that one.',
  github_account_changed: 'You are signed in with another account now. Connect GitHub again.',
  github_installation_not_found: NOT_CONFIRMED,
  github_oauth_unavailable: GITHUB_UNAVAILABLE,
  github_lookup_unavailable: GITHUB_UNAVAILABLE,
};

function statusOf(account: GitHubStatus): Status {
  if (account.connected) return { kind: 'connected', login: account.login };
  return { kind: account.available === false ? 'unavailable' : 'disconnected' };
}

function refusal(error: unknown): string {
  const code = error instanceof ApiError ? (error.body as { error?: unknown } | null)?.error : undefined;
  return REFUSALS[String(code)] ?? 'GitHub did not answer. Try again in a minute.';
}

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
    // Someone changed which repositories the App may use. GitHub saved that before it came back here.
    updated: params.get('setup_action') === 'update',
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
      if (mounted.current) setStatus(statusOf(account));
    } catch {
      if (mounted.current) setStatus({ kind: 'error' });
    }
  }, []);

  const finishInstall = useCallback(
    async (id: string | null, started: boolean) => {
      setStatus({ kind: 'loading' });
      const { code, updated } = callback;
      const stored = () => getGitHubStatus().catch((): GitHubStatus => ({ connected: false }));
      let account: GitHubStatus = updated ? await stored() : { connected: false };
      let failure = '';
      // A change of the repository list may come back without a code: it is saved all the same.
      if (!account.connected && started && id !== null && !(updated && code === null)) {
        try {
          // Without a code the App did not request user authorization, so ownership cannot be proven.
          if (code === null) failure = NOT_CONFIRMED;
          else account = await connectGitHubInstallation(id, code, userId);
        } catch (error) {
          failure = refusal(error);
        }
        // An account connected before stays connected when another one is refused.
        if (failure && !updated) account = await stored();
      }
      if (!mounted.current) return;
      if (failure === GITHUB_UNAVAILABLE) {
        failure = '';
        if (!account.connected) account = { connected: false, available: false };
      }
      setError(failure);
      if (updated) setStatus({ kind: 'updated', login: account.login });
      else setStatus(statusOf(account));
    },
    [callback, userId],
  );

  /* Runs once even when StrictMode replays the effect: the install state is single use. */
  const started = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      if (callback.state !== null || callback.updated) {
        // GitHub came back (an org install awaiting approval brings no installation_id, a change made in GitHub's own
        // settings no state). Drop the one-shot callback parameters so a reload never replays them.
        const returnedNext = readGitHubInstallState(callback.state, userId);
        navigate(`/connect/github?next=${encodeURIComponent(safeNext(returnedNext, '/all'))}`, { replace: true });
        void (callback.updated || (callback.installationId && returnedNext !== null)
          ? finishInstall(callback.installationId, returnedNext !== null)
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
      setStatus({ kind: 'unavailable' });
      return;
    }
    setLinking(true);
    window.location.assign(url);
  }

  const goOn = () => navigate(next, { replace: true });

  return (
    <main
      className="auth-screen connect-screen"
      onKeyDown={(event) => {
        // Preserve native Enter activation before spatial navigation handles the key.
        if (event.key === 'Enter') event.stopPropagation();
      }}
    >
      <GlassPane strong className="auth-card connect-card">
        <h1>{status.kind === 'updated' ? 'GitHub updated' : 'Connect GitHub'}</h1>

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
        {status.kind === 'unavailable' && (
          <div className="connect-stack">
            <p className="github-connected">{GITHUB_UNAVAILABLE}</p>
            <GlassButton tone="go" size="lg" block onClick={goOn}>
              Continue
            </GlassButton>
          </div>
        )}
        {status.kind === 'updated' && (
          <div className="connect-stack">
            <p className="github-connected">
              Your repositories are saved.
              {status.login && (
                <>
                  {' '}
                  Connected as <strong>@{status.login}</strong>
                </>
              )}
            </p>
            <GlassButton tone="go" size="lg" block onClick={goOn}>
              Continue
            </GlassButton>
          </div>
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
            <GlassButton tone="go" size="lg" block onClick={goOn}>
              Continue
            </GlassButton>
          </div>
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        {error && status.kind === 'disconnected' && (
          <GlassButton tone="ghost" size="lg" block onClick={goOn}>
            Go on without GitHub
          </GlassButton>
        )}
      </GlassPane>
    </main>
  );
}
