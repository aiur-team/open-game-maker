import { useSyncExternalStore } from 'react';

/** The three app roles, lowest first. */
export type AppRole = 'player' | 'creator' | 'admin';
export const APP_ROLES: readonly AppRole[] = ['player', 'creator', 'admin'];

type PlatformRole = 'maintainer' | 'admin' | 'qa' | 'none';
type Access = { capability: 'creator' | 'player'; platformRole?: PlatformRole; commandOwner?: boolean };

const KEY = 'ogm.viewAs';
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: { userId: string; role: AppRole } | null } = { raw: null, value: null };

function read(): { userId: string; role: AppRole } | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cached.raw) return cached.value;
  let value: { userId: string; role: AppRole } | null = null;
  try {
    const parsed = raw ? (JSON.parse(raw) as { userId?: unknown; role?: unknown }) : null;
    if (parsed && typeof parsed.userId === 'string' && APP_ROLES.includes(parsed.role as AppRole))
      value = { userId: parsed.userId, role: parsed.role as AppRole };
  } catch {
    value = null;
  }
  cached = { raw, value };
  return value;
}

function write(value: { userId: string; role: AppRole } | null) {
  try {
    if (value) sessionStorage.setItem(KEY, JSON.stringify(value));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Without storage the choice cannot be kept; the app keeps showing the real role.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The role this account really has, from `/me`. */
export function realRole(access: Access | null | undefined): AppRole {
  if (access?.platformRole === 'admin' || access?.platformRole === 'maintainer') return 'admin';
  return access?.capability === 'creator' ? 'creator' : 'player';
}

/** The role the signed-in user chose to view the app as, or null for their real role. Client-side only. */
export function useViewAs(userId: string | undefined): AppRole | null {
  const stored = useSyncExternalStore(subscribe, read, () => null);
  return userId && stored?.userId === userId ? stored.role : null;
}

export function setViewAs(userId: string, role: AppRole | null) {
  write(role ? { userId, role } : null);
}

/** Forgets the choice; sign-out calls this. */
export function clearViewAs() {
  write(null);
}

/** Lowers `/me` to the viewed role so every gate reading it hides what that role can't use. Never raises it. */
export function applyViewAs<T extends Access>(access: T, viewAs: AppRole | null): T {
  if (!viewAs || APP_ROLES.indexOf(viewAs) >= APP_ROLES.indexOf(realRole(access))) return access;
  return {
    ...access,
    capability: viewAs === 'player' ? 'player' : access.capability,
    ...(access.platformRole === undefined ? {} : { platformRole: 'none' as const }),
    ...(access.commandOwner === undefined ? {} : { commandOwner: false }),
  };
}
