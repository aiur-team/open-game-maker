import type { FormEvent } from 'react';

import { InstanceLogo } from '../../app/InstanceLogo';
import { GlassBoardButton, GlassBoardInput, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { TOWN_POSTER } from '../title/TitleTown';
import './invite-signin.css';

/**
 * Sign-in for somebody who opened an invite (Join.dc.html, #3946). It only draws: SignInScreen sends the same link and
 * starts the same passkey sign-in as on its own card.
 */
export function InviteSignIn({
  email,
  pending,
  error,
  onEmail,
  onSubmit,
  onPasskey,
}: {
  email: string;
  pending: 'magic-link' | 'passkey' | 'google' | null;
  error: string;
  onEmail(email: string): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
  onPasskey?: () => void;
}) {
  return (
    <main className="g rim ji">
      <picture className="ji-town" aria-hidden="true">
        <source media="(orientation: portrait)" srcSet={`${TOWN_POSTER}-portrait.webp`} />
        <img src={`${TOWN_POSTER}-landscape.webp`} alt="" />
      </picture>
      <div className="ji-page">
        <InstanceLogo
          className="ji-logo"
          defaultSource="/brand/logo.webp"
          alt="Open Game Maker"
          width="1388"
          height="554"
        />
        <form className="pane ji-card" onSubmit={onSubmit}>
          <h1>You’re invited</h1>
          <div>
            <GlassTag className="ji-tag">
              <svg viewBox="0 0 24 24" width={16} height={16} aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
              </svg>
              Play
            </GlassTag>
          </div>
          <div className="field">
            <label htmlFor="signin-email">Email</label>
            <GlassBoardInput
              id="signin-email"
              autoComplete="email"
              required
              type="email"
              value={email}
              onChange={(event) => onEmail(event.target.value)}
            />
          </div>
          <GlassBoardButton className="btn go block" disabled={pending !== null} type="submit">
            {pending === 'magic-link' ? 'Sending…' : 'Join'}
          </GlassBoardButton>
          {onPasskey && (
            <GlassBoardButton className="btn ghost block" disabled={pending !== null} onClick={onPasskey}>
              <Icon name="passkey" size={20} />
              {pending === 'passkey' ? 'Opening passkey…' : 'Join with a passkey'}
            </GlassBoardButton>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </div>
    </main>
  );
}
