import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';

import { GlassMenuItem } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import './menu-family.css';
import './menu-row.css';

/** Each thing keeps its icon and its colour in every More page (#3827). */
export const MENU_LOOKS = {
  activity: { icon: 'menuActivity', color: 'var(--purple-b)' },
  admin: { icon: 'menuAdmin', color: 'var(--aqua-b)' },
  ask: { icon: 'speak', color: 'var(--blue-b)' },
  edit: { icon: 'edit', color: 'var(--yellow-b)' },
  invite: { icon: 'coop', color: 'var(--purple-b)' },
  join: { icon: 'door', color: 'var(--orange-b)' },
  members: { icon: 'party', color: 'var(--aqua-b)' },
  releases: { icon: 'publish', color: 'var(--blue-b)' },
  settings: { icon: 'menuSettings', color: 'var(--yellow-b)' },
  signOut: { icon: 'menuSignOut', color: 'var(--red-b)' },
  snapshot: { icon: 'send', color: 'var(--blue-b)' },
  versions: { icon: 'versions', color: 'var(--green-b)' },
} as const;

type MenuRowFace = {
  icon: string;
  color: string;
  label: string;
  /** What stands behind the words, such as the arrow of a row that opens a page. */
  children?: ReactNode;
};

function Face({ icon, color, label, children }: MenuRowFace) {
  return (
    <>
      <span className="mf-tint" style={{ '--k': color } as CSSProperties}>
        <Icon name={icon} />
      </span>
      <span className="mf-grow">{label}</span>
      {children}
    </>
  );
}

/** A row of a More page: its coloured tile, then its words. */
export function MenuRow({
  icon,
  color,
  label,
  children,
  ...props
}: MenuRowFace & Omit<ComponentProps<typeof GlassMenuItem>, 'color'>) {
  return (
    <GlassMenuItem {...props}>
      <Face icon={icon} color={color} label={label}>
        {children}
      </Face>
    </GlassMenuItem>
  );
}

/** The same row as a link: a router Link cannot be the library's row, so it carries the row's classes. */
function MenuLinkRow({
  icon,
  color,
  label,
  className = '',
  ...props
}: Omit<MenuRowFace, 'children'> & Omit<ComponentProps<typeof Link>, 'color' | 'children'>) {
  return (
    <Link {...props} className={`ogm-glass-row ogm-glass-menu-item ${className}`.trim()}>
      <Face icon={icon} color={color} label={label} />
    </Link>
  );
}

/** What belongs to the account closes a More page, and Sign out is always its last row (Kevin, 2026-12-22). */
export function AccountMenuRows({
  admin,
  signedIn,
  signingOut,
  rowClass,
  onClose,
  onSignOut,
}: {
  admin: boolean;
  signedIn: boolean;
  signingOut: boolean;
  rowClass?: string;
  onClose?(): void;
  onSignOut(): void;
}) {
  return (
    <>
      <MenuLinkRow {...MENU_LOOKS.settings} className={rowClass} label="Settings" to="/settings" onClick={onClose} />
      {admin ? (
        <MenuLinkRow {...MENU_LOOKS.admin} className={rowClass} label="Admin" to="/admin" onClick={onClose} />
      ) : null}
      {signedIn ? (
        <MenuRow
          {...MENU_LOOKS.signOut}
          className={rowClass}
          label="Sign out"
          disabled={signingOut}
          onClick={onSignOut}
        />
      ) : null}
    </>
  );
}
