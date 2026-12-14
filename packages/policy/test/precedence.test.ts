import { describe, expect, it } from 'vitest';

import { authorize, type Actor } from '../src/index.js';

const creator: Actor = {
  userId: 'creator',
  platformRole: 'none',
  capability: 'creator',
};
const admin: Actor = { ...creator, userId: 'admin', platformRole: 'admin' };
const maintainer: Actor = { ...creator, userId: 'maintainer', platformRole: 'maintainer' };

describe('deny-wins precedence', () => {
  it('takes editing away from an owner demoted to player-only and gives it back on promotion', () => {
    // Capability is read per request, so a demotion must stop edits on the owner's own game, not only new games.
    const own = { ownerId: creator.userId, visibility: 'listed' } as const;
    const player: Actor = { ...creator, capability: 'player' };
    for (const action of ['game.edit', 'game.publish', 'job.edit', 'job.cancel', 'game.fork', 'game.delist'] as const)
      expect(authorize(player, action, own)).toEqual({ ok: false, reason: 'creator_required' });
    expect(authorize(player, 'game.play', own).ok).toBe(true);
    expect(authorize(creator, 'game.edit', own).ok).toBe(true);
  });
  it('requires audit for a maintainer helping with another owner game', () => {
    const resource = { ownerId: 'another-user' };
    expect(authorize(maintainer, 'game.edit', resource)).toEqual({ ok: false, reason: 'audit_required' });
    expect(authorize(maintainer, 'game.edit', { ...resource, audit: true })).toEqual({ ok: true, reason: 'audited' });
  });

  it('fails closed when an owner action omits the owner', () => {
    expect(authorize(maintainer, 'game.publish', { audit: true })).toEqual({
      ok: false,
      reason: 'owner_required',
    });
  });

  it('lets an admin edit, publish and play any game (Kevin 2026-12-09: admin sees and does everything)', () => {
    const other = { ownerId: 'creator', visibility: 'private' as const, releaseState: 'coming_soon' as const };
    for (const action of ['game.edit', 'game.publish', 'game.play', 'game.delist', 'job.create'] as const)
      expect(authorize(admin, action, other)).toEqual({ ok: true });
    expect(authorize(creator, 'game.edit', { ...other, ownerId: 'admin' })).toEqual({ ok: false, reason: 'not_owner' });
  });

  it('lets creators invite players or room guests, and nothing else (no member invites, core#2272)', () => {
    const base = {};
    expect(authorize(creator, 'member.invite', { ...base, inviteKind: 'play' })).toEqual({ ok: true });
    expect(authorize(creator, 'member.invite', { ...base, inviteKind: 'room' })).toEqual({ ok: true });
    expect(authorize(creator, 'member.invite', { ...base, inviteKind: 'member' as never })).toEqual({
      ok: false,
      reason: 'not_allowed',
    });
  });

  it('lets any player invite to a room they host, but not grant play access (Kevin 2026-12-09)', () => {
    const player: Actor = { ...creator, capability: 'player' };
    const base = {};
    expect(authorize(player, 'member.invite', { ...base, inviteKind: 'room' })).toEqual({ ok: true });
    expect(authorize(player, 'member.invite', { ...base, inviteKind: 'play' })).toEqual({
      ok: false,
      reason: 'not_allowed',
    });
  });

  it('requires ownership or an explicit grant to play a private game', () => {
    const base = { ownerId: 'another-user', visibility: 'private' as const };
    expect(authorize(creator, 'game.play', base)).toEqual({ ok: false, reason: 'private_game' });
    expect(authorize(creator, 'game.play', { ...base, granted: true })).toEqual({ ok: true });
    expect(authorize(creator, 'game.play', { ...base, ownerId: creator.userId })).toEqual({ ok: true });
  });

  it('lets every account play a listed released game of any owner, with no family scope (core#2269)', () => {
    const player: Actor = { ...creator, capability: 'player' };
    const game = { ownerId: 'another-user', visibility: 'listed' as const };
    expect(authorize(player, 'game.play', game)).toEqual({ ok: true });
    expect(authorize(creator, 'game.play', game)).toEqual({ ok: true });
    expect(authorize(player, 'game.play', { ...game, visibility: 'private' })).toEqual({
      ok: false,
      reason: 'private_game',
    });
    expect(authorize(player, 'game.play', { ...game, visibility: 'private', granted: true })).toEqual({ ok: true });
    expect(authorize(player, 'game.edit', game)).toEqual({ ok: false, reason: 'creator_required' });
  });

  it('restricts coming soon games to owners, admins, and grant holders', () => {
    const base = {
      ownerId: 'another-user',
      visibility: 'listed' as const,
      releaseState: 'coming_soon' as const,
    };
    expect(authorize(creator, 'game.play', base)).toEqual({ ok: false, reason: 'coming_soon' });
    expect(authorize(creator, 'game.play', { ...base, granted: true })).toEqual({ ok: true });
    expect(authorize(creator, 'game.play', { ...base, ownerId: creator.userId })).toEqual({ ok: true });
    expect(authorize(admin, 'game.play', base)).toEqual({ ok: true });
    const player: Actor = { ...creator, capability: 'player' };
    expect(authorize(player, 'game.play', base)).toEqual({ ok: false, reason: 'coming_soon' });
    expect(authorize(player, 'game.play', { ...base, gameAccess: 'play' })).toEqual({ ok: true });
    expect(authorize(creator, 'game.edit', { ...base, granted: true })).toEqual({ ok: false, reason: 'not_owner' });
  });

  it('fails closed when game visibility or invitation kind is missing', () => {
    expect(
      authorize(creator, 'game.play', {
        visibility: 'listed',
        releaseState: 'invalid' as 'released',
      }),
    ).toEqual({ ok: false, reason: 'release_state_invalid' });
    expect(authorize(creator, 'game.play', { ownerId: creator.userId })).toEqual({
      ok: false,
      reason: 'visibility_required',
    });
    expect(authorize(creator, 'member.invite', {})).toEqual({
      ok: false,
      reason: 'invite_kind_required',
    });
  });
});
