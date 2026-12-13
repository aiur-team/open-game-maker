import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassRow, GlassSegmented } from '../../components/glass';
import { useRepoVisibilityPreference } from '../../features/settings/useRepoVisibilityPreference';
import { getGitHubStatus, type GitHubStatus } from '../../lib/api/auth';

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
  if (connection?.connected) label = connection.login ? `Connected as @${connection.login}` : 'Connected to GitHub';
  else if (connection) label = 'Connect GitHub';

  return (
    <section
      className="settings-section"
      aria-labelledby="settings-github"
      onKeyDown={(event) => {
        // Let native links and buttons handle Enter before the app's spatial navigation sees it.
        if (event.key === 'Enter') event.stopPropagation();
      }}
    >
      <h2 className="settings-cap" id="settings-github">
        GitHub
      </h2>
      <div className="settings-group">
        <Link className="ogm-glass-row settings-row settings-github-link" to="/connect/github?next=%2Fsettings">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 2.9.8.1-.6.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.7 9.7 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" />
          </svg>
          <span className="settings-grow">{label}</span>
          <Icon name="caretRight" />
        </Link>
        {connection?.connected && (
          <GlassRow className="settings-row settings-visibility">
            <span className="settings-visibility-label">New games</span>
            <GlassSegmented
              label="New games"
              value={visibility}
              options={visibilityOptions}
              onValueChange={chooseVisibility}
            />
          </GlassRow>
        )}
      </div>
      {visibilityError && <small role="alert">{visibilityError}</small>}
    </section>
  );
}
