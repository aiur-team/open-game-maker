export type AdminRoleSource = { platformRole: 'maintainer' | 'admin' | 'qa' | 'none' };

export function requireAdmin(session: AdminRoleSource | null): 'ok' | 'redirect' {
  return session && (session.platformRole === 'admin' || session.platformRole === 'maintainer') ? 'ok' : 'redirect';
}

export type OwnedGame = { ownerId: string; canManageAccess?: boolean };

/**
 * Whether this viewer may do what the game's owner may: the owner and every administrator. The API decides
 * (`canManageAccess`); an answer without it, from an older API or another list, leaves the owner alone.
 */
export function hasOwnerRights(game: OwnedGame, viewerId: string | undefined): boolean {
  return viewerId !== undefined && (game.canManageAccess ?? game.ownerId === viewerId);
}
