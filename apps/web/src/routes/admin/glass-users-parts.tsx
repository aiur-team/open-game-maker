import { useSyncExternalStore } from 'react';

import { GlassSegmented } from '../../components/glass/GlassForms';
import type { AdminAllowedUser, AllowListRole } from './types';

const roles: AllowListRole[] = ['player', 'maker', 'admin'];
export const userRoleLabel: Record<AllowListRole | 'qa', string> = {
  player: 'Player',
  maker: 'Maker',
  admin: 'Admin',
  qa: 'QA',
};
export const personName = (user: AdminAllowedUser) => user.name || user.email;
export const hasJoined = (user: AdminAllowedUser) => user.name != null || user.lastSignInAt !== null;

const landscapeQuery = '(orientation: landscape) and (max-height: 600px)';
function subscribeLandscape(onChange: () => void) {
  const media = window.matchMedia?.(landscapeQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}
function landscapeSnapshot() {
  return window.matchMedia?.(landscapeQuery).matches ?? false;
}

const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** When the invite went out: adding a user sends it at once, and Resend sends it again. */
export function sentText(user: AdminAllowedUser, resent: boolean): string {
  const added = new Date(user.addedAt);
  if (resent || added.toDateString() === new Date().toDateString()) return 'sent today';
  return Number.isNaN(added.getTime()) ? 'invited' : `sent ${shortDate.format(added)}`;
}

/** When this person last signed in. */
export function signedInText(user: AdminAllowedUser, now = new Date()): string | null {
  const at = user.lastSignInAt ? new Date(user.lastSignInAt) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  const midnight = (date: Date) => new Date(date).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 0) return 'here today';
  return days === 1 ? 'here yesterday' : `here ${shortDate.format(at)}`;
}

/** The boards' sideways layout, with the invite form beside the list. */
export const useLandscapeUsers = () => useSyncExternalStore(subscribeLandscape, landscapeSnapshot, () => false);

export function RoleChoice({
  value,
  disabled,
  onChange,
}: {
  value: AllowListRole;
  disabled: boolean;
  onChange(role: AllowListRole): void;
}) {
  return (
    <GlassSegmented
      label="Role"
      value={value}
      disabled={disabled}
      rim="glass"
      block
      options={roles.map((role) => ({ value: role, label: userRoleLabel[role] }))}
      onValueChange={(role) => onChange(role as AllowListRole)}
    />
  );
}
