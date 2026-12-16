import type { Action, Actor, Authorization, Resource } from './types.js';

const ownerActions = new Set<Action>(['game.edit', 'game.publish', 'job.edit']);
const adminActions = new Set<Action>([
  'admin.budget.set',
  'admin.members.manage',
  'admin.settings.set',
  'admin.analytics.read',
  'game.flag_abuse',
  'admin.gameplay.set',
]);

const allowed = (): Authorization => ({ ok: true });
const denied = (reason: string): Authorization => ({ ok: false, reason });

export function authorize(actor: Actor, action: Action, resource: Resource = {}): Authorization {
  if (
    resource.releaseState !== undefined &&
    resource.releaseState !== 'released' &&
    resource.releaseState !== 'coming_soon'
  )
    return denied('release_state_invalid');
  if (actor.platformRole === 'qa') return action === 'game.play' ? allowed() : denied('qa_read_only');
  /* Admin sees and does everything (Kevin 2026-12-09); the API still hides delisted games from everyone else. */
  if (actor.platformRole === 'admin') return allowed();
  if (action === 'admin.game_import.manage') return denied('admin_required');
  if (action === 'game.fork' && actor.capability !== 'creator') return denied('creator_required');
  if (ownerActions.has(action) && resource.ownerId === undefined) return denied('owner_required');

  if (
    (action === 'game.play' || action === 'game.fork') &&
    resource.gameAccess === 'hide' &&
    resource.ownerId !== actor.userId
  )
    return denied('game_hidden');

  if (action === 'game.create') return actor.capability === 'creator' ? allowed() : denied('creator_required');

  if (
    (action === 'game.edit' || action === 'game.publish' || action === 'job.edit' || action === 'job.cancel') &&
    actor.capability !== 'creator'
  )
    return denied('creator_required');

  // An owner's explicit edit grant is ordinary authorization, not maintainer
  // break-glass access, and applies equally to creators with that role.
  if (
    (action === 'game.edit' || action === 'game.publish') &&
    resource.gameAccess === 'edit' &&
    actor.capability === 'creator'
  )
    return allowed();

  if (actor.platformRole === 'maintainer') {
    if (ownerActions.has(action) && resource.ownerId !== actor.userId) {
      return resource.audit ? { ok: true, reason: 'audited' } : denied('audit_required');
    }
    return allowed();
  }

  if (ownerActions.has(action)) {
    if (actor.capability !== 'creator') return denied('creator_required');
    return resource.ownerId === actor.userId ? allowed() : denied('not_owner');
  }

  if (action === 'job.create') {
    if (actor.capability !== 'creator') return denied('creator_required');
    return resource.ownerId === actor.userId ? allowed() : denied('not_owner');
  }

  if (action === 'job.cancel') {
    if (actor.capability !== 'creator') return denied('creator_required');
    return resource.ownerId === actor.userId ? allowed() : denied('not_owner');
  }

  if (adminActions.has(action)) return denied('admin_required');

  if (action === 'game.delist') {
    if (actor.capability !== 'creator') return denied('creator_required');
    return resource.ownerId === actor.userId ? allowed() : denied('not_owner');
  }

  if (action === 'member.invite') {
    if (resource.inviteKind === undefined) return denied('invite_kind_required');
    /* Any player may invite to a room they host (the room route checks the host); play access stays a creator's. */
    if (resource.inviteKind === 'room') return allowed();
    return actor.capability === 'creator' && resource.inviteKind === 'play' ? allowed() : denied('not_allowed');
  }

  if (action === 'game.play') {
    if (resource.visibility === undefined) return denied('visibility_required');
    if (resource.gameAccess === 'play' || resource.gameAccess === 'edit') return allowed();
    if (resource.releaseState === 'coming_soon') {
      return resource.ownerId === actor.userId || resource.granted === true ? allowed() : denied('coming_soon');
    }
    if (resource.visibility === 'listed') return allowed();
    if (resource.visibility !== 'private') return denied('visibility_required');
    return resource.ownerId === actor.userId || resource.granted === true ? allowed() : denied('private_game');
  }

  if (action === 'game.fork') {
    if (actor.capability !== 'creator') return denied('creator_required');
    if (resource.ownerId === actor.userId) return allowed();
    if (resource.releaseState === 'coming_soon') return denied('coming_soon');
    return actor.capability === 'creator' && resource.visibility === 'listed' ? allowed() : denied('not_allowed');
  }

  if (action === 'report.file') return allowed();
  if (action === 'report.view') return denied('admin_required');
  return denied('not_allowed');
}
