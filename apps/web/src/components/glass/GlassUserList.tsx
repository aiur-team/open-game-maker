import type { ReactNode } from 'react';

import { GlassPane, GlassRow } from './Glass';
import { GlassMenuItem } from './GlassChrome';
import './user-list.css';

type UserRole = 'admin' | 'maker' | 'player' | 'owner' | 'invited' | 'qa';

export function GlassUserList({
  label,
  children,
  className,
  material,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  /** The canvas's plain list card, for a page whose board has no glass rim (Users, Admin, Access). */
  material?: 'canvas';
}) {
  const classes = [material && `ogm-user-list-${material}`, className].filter(Boolean).join(' ');
  return (
    <GlassPane surface="card" className={classes || undefined}>
      <ul className="ogm-user-list" role="list" aria-label={label}>
        {children}
      </ul>
    </GlassPane>
  );
}

/** The letter in a user's round picture: the first letter or digit of the name. */
export const userInitial = (name: string) =>
  (name.match(/[\p{L}\p{N}]/u)?.[0] ?? name.trim().charAt(0)).toLocaleUpperCase();

/** The arrow at the end of a row. */
export const GlassUserChevron = () => (
  <svg
    className="ogm-user-chevron"
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M9 5l7 7-7 7" />
  </svg>
);

type UserRowProps = {
  name: string;
  role: UserRole;
  detail: ReactNode;
  className?: string;
  onClick?: () => void;
  /** A button of its own at the end of the row, beside what the row itself opens. */
  action?: ReactNode;
  /** Leave the arrow out where the row's board has none. */
  arrow?: boolean;
};

export function GlassUserRow({ name, role, detail, onClick, action, arrow = true, className }: UserRowProps) {
  const content = (
    <>
      <span className="ogm-user-avatar" data-role={role} aria-hidden="true">
        {role === 'invited' ? (
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 7l9 6 9-6" />
          </svg>
        ) : (
          userInitial(name)
        )}
      </span>
      <span className="ogm-user-copy">
        <span className="ogm-user-name">{name}</span> <span className="ogm-user-detail">{detail}</span>
      </span>
    </>
  );
  return (
    <li className={className} data-split={onClick && action ? '' : undefined}>
      {onClick ? (
        <GlassMenuItem className="ogm-user-row" onClick={onClick}>
          {content}
          {arrow && <GlassUserChevron />}
        </GlassMenuItem>
      ) : (
        <GlassRow className="ogm-user-row">
          {content}
          {action}
        </GlassRow>
      )}
      {onClick && action}
    </li>
  );
}
