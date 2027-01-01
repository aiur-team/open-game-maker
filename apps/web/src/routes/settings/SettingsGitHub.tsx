import { type KeyboardEvent, useEffect, useState } from 'react';
import { Link } from 'react-router';

import { GlassRow, GlassSegmented } from '../../components/glass';
import { useRepoVisibilityPreference } from '../../features/settings/useRepoVisibilityPreference';
import { getGitHubStatus, GITHUB_UNAVAILABLE, type GitHubStatus } from '../../lib/api/auth';
import kit from '../glass-kit.module.css';

const visibilityOptions = [
  {
    value: 'public',
    label: (
      <span className="settings-visibility-option">
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
        Public
      </span>
    ),
  },
  {
    value: 'private',
    label: (
      <span className="settings-visibility-option">
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        Private
      </span>
    ),
  },
];

export function SettingsGitHub() {
  const [connection, setConnection] = useState<GitHubStatus>();
  const { visibility, chooseVisibility, visibilityError } = useRepoVisibilityPreference();

  useEffect(() => {
    let active = true;
    getGitHubStatus().then(
      (status) => {
        if (active) setConnection(status);
      },
      () => {
        // Keep the link available. The connection screen can retry the status request.
      },
    );
    return () => {
      active = false;
    };
  }, []);

  let label = 'GitHub connection';
  let detail = '';
  if (connection?.connected) {
    label = connection.login ? `Connected as @${connection.login}` : 'Connected to GitHub';
    detail = connection.login ? `@${connection.login}` : 'Connected';
  } else if (connection?.available === false) {
    detail = GITHUB_UNAVAILABLE;
  } else if (connection) {
    label = 'Connect GitHub';
    detail = 'Connect';
  }
  // Let native links and buttons handle Enter before the app's spatial navigation sees it.
  const keepEnter = (event: KeyboardEvent) => {
    if (event.key === 'Enter') event.stopPropagation();
  };

  const what = (
    <>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
        <path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 2.9.8.1-.6.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.7 9.7 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" />
      </svg>
      <div className="account-grow">
        <div className="account-t">{detail || 'Connect'}</div>
      </div>
    </>
  );

  return (
    <section className="account-sec" aria-labelledby="account-github">
      <h2 className={kit.cap} id="account-github">
        GitHub
      </h2>
      {/* A row that leads nowhere is no link. */}
      {connection?.available === false ? (
        <div className="ogm-glass-row">{what}</div>
      ) : (
        <Link
          className="ogm-glass-row"
          to="/connect/github?next=%2Fsettings%2Faccount"
          aria-label={label}
          onKeyDown={keepEnter}
        >
          {what}
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M9 5l7 7-7 7" />
          </svg>
        </Link>
      )}
      {connection?.connected && (
        <GlassRow className="settings-visibility" onKeyDown={keepEnter}>
          <span className="settings-visibility-label">New games</span>
          <GlassSegmented
            label="New games"
            value={visibility}
            options={visibilityOptions}
            onValueChange={chooseVisibility}
          />
        </GlassRow>
      )}
      {visibilityError && <small role="alert">{visibilityError}</small>}
    </section>
  );
}
