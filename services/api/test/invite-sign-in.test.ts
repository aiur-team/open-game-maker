import { describe, expect, it } from 'vitest';

import { schema } from '@ogm/db';

import { isAllowedEmail, removeAllowedUser, signInRoleForEmail } from '../src/auth/allow-list.js';
import { makeDeps } from './helpers.js';

// A play invitation must let the invitee sign in: the join link sends them to the sign-in screen,
// and an address that is not allowed gets no sign-in email (an invited player saw nothing arrive).
const NOW = Date.parse('2026-12-03T15:00:00.000Z');

function seed(invite: { email: string; expiresAt?: string; acceptedAt?: string; revokedAt?: string }) {
  const deps = makeDeps();
  const at = new Date(NOW).toISOString();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  deps.db
    .insert(schema.invitations)
    .values({
      id: 'i_1',
      kind: 'play',
      email: invite.email,
      tokenHash: 'h',
      gameId: 'g_1',
      inviterId: 'u_1',
      expiresAt: invite.expiresAt ?? new Date(NOW + 3_600_000).toISOString(),
      acceptedAt: invite.acceptedAt ?? null,
      revokedAt: invite.revokedAt ?? null,
      createdAt: at,
    })
    .run();
  return deps;
}

describe('sign-in for invited addresses', () => {
  it('lets an open invitation sign in as a player, case-insensitively', () => {
    const deps = seed({ email: 'invitee@example.com' });
    expect(isAllowedEmail(deps.db, 'Invitee@Example.com', NOW)).toBe(true);
    expect(signInRoleForEmail(deps.db, 'invitee@example.com', NOW)).toBe('player');
  });

  it('refuses addresses whose invitation expired, was revoked, or never existed', () => {
    expect(
      isAllowedEmail(
        seed({ email: 'a@example.com', expiresAt: new Date(NOW - 1).toISOString() }).db,
        'a@example.com',
        NOW,
      ),
    ).toBe(false);
    expect(
      isAllowedEmail(seed({ email: 'a@example.com', revokedAt: new Date(NOW).toISOString() }).db, 'a@example.com', NOW),
    ).toBe(false);
    expect(isAllowedEmail(seed({ email: 'a@example.com' }).db, 'stranger@example.com', NOW)).toBe(false);
  });

  it('does not let an accepted invitation stand in for the allow list once the address is removed', () => {
    const deps = seed({ email: 'a@example.com', acceptedAt: new Date(NOW).toISOString() });
    removeAllowedUser(deps.db, 'a@example.com');
    expect(isAllowedEmail(deps.db, 'a@example.com', NOW)).toBe(false);
  });

  // Accepting a play invitation puts the address on the list, so an open one would undo the removal (core#2272).
  it('revokes an open invitation when its address is removed from the list', () => {
    const deps = seed({ email: 'a@example.com' });
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: 'a@example.com', role: 'player', addedBy: 'u_1', addedAt: new Date(NOW).toISOString() })
      .run();
    expect(removeAllowedUser(deps.db, 'a@example.com')).toBe(true);
    expect(deps.db.select().from(schema.invitations).get()?.revokedAt).not.toBeNull();
    expect(isAllowedEmail(deps.db, 'a@example.com', NOW)).toBe(false);
  });
});
