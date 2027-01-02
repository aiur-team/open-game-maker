import type { FormEvent } from 'react';

import { InstanceLogo } from '../../app/InstanceLogo';
import { GlassBoardButton, GlassBoardInput } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { TOWN_POSTER } from '../title/TitleTown';
import './invite-signin.css';

/**
 * What an invitation lets its friend do, as the allow list names it. An invitation from Admin names it in its link; a
 * room link and a play invitation's mail are always for a player.
 */
export type InviteRole = 'player' | 'maker' | 'admin';

// Kevin, 2026-12-23: the heading names the invite's role; the board's role tags read as confusing and are left out.
const heading: Record<InviteRole, string> = {
  player: 'You’re invited to play',
  maker: 'You’re invited to make games',
  admin: 'You’re invited as an admin',
};

export const inviteRole = (value: string | null): InviteRole | null =>
  value !== null && Object.hasOwn(heading, value) ? (value as InviteRole) : null;

/**
 * Sign-in for somebody who opened an invite (Join.dc.html, #3946). It only draws: SignInScreen sends the same link and
 * starts the same passkey sign-in as on its own card.
 */
export function InviteSignIn({
  role,
  email,
  pending,
  error,
  onEmail,
  onSubmit,
  onPasskey,
}: {
  role: InviteRole;
  email: string;
  pending: 'magic-link' | 'passkey' | 'google' | null;
  error: string;
  onEmail(email: string): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
  onPasskey?: () => void;
}) {
  return (
    <main className="g ji">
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
          <h1>{heading[role]}</h1>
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
