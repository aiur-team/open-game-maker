import type { ReactNode } from 'react';

import { GlassMenuItem, GlassPlayButton, GlassStatus, GlassUserChevron } from '../../../components/glass';

/** A row of the Versions page. It opens in place, and the circle beside the arrow plays the version. */
export function VersionRow({
  name,
  detail,
  live = false,
  play,
  open,
  onToggle,
  onNavigate,
  children,
}: {
  name: string;
  detail?: string;
  live?: boolean;
  /** Where the version is played. */
  play?: string;
  open: boolean;
  onToggle(): void;
  onNavigate?(): void;
  children: ReactNode;
}) {
  return (
    <li className="mf-version">
      <GlassMenuItem className="ogm-user-row" aria-expanded={open} onClick={onToggle}>
        <span className="ogm-user-copy mf-version-copy">
          <span className="mf-version-title">
            <span className="ogm-user-name">{name}</span> {live ? <GlassStatus tone="done">Live</GlassStatus> : null}
          </span>{' '}
          {detail ? <span className="ogm-user-detail">{detail}</span> : null}
        </span>
        <GlassUserChevron />
      </GlassMenuItem>
      {play ? (
        <GlassPlayButton size="sm" to={play} aria-label={`Play ${name}`} data-beside onClick={onNavigate} />
      ) : null}
      {open ? <div className="mf-version-detail">{children}</div> : null}
    </li>
  );
}
