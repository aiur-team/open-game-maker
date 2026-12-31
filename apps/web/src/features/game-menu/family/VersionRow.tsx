import type { ComponentProps, ReactNode } from 'react';

import {
  GlassMenuItem,
  GlassPlayButton,
  GlassStatus,
  GlassUserChevron,
  GlassWaitingDot,
} from '../../../components/glass';

/** A row of the Versions window. It opens in place, and the circle beside the arrow plays the version. */
export function VersionRow({
  name,
  detail,
  status,
  waiting,
  play,
  open,
  onToggle,
  onNavigate,
  children,
}: {
  name: string;
  detail?: string;
  status?: { tone: ComponentProps<typeof GlassStatus>['tone']; label: string };
  /** What the orange mark after the name says. */
  waiting?: string;
  /** Where the version is played. */
  play?: string;
  open: boolean;
  onToggle(): void;
  onNavigate?(): void;
  children?: ReactNode;
}) {
  return (
    <li className="mf-version">
      <GlassMenuItem className="ogm-user-row" aria-expanded={open} onClick={onToggle}>
        <span className="ogm-user-copy mf-version-copy">
          <span className="mf-version-title">
            <span className="ogm-user-name">{name}</span>{' '}
            {status ? <GlassStatus tone={status.tone}>{status.label}</GlassStatus> : null}
            {waiting ? <GlassWaitingDot label={waiting} /> : null}
          </span>{' '}
          {detail ? <span className="ogm-user-detail">{detail}</span> : null}
        </span>
        <GlassUserChevron />
      </GlassMenuItem>
      {play ? (
        <GlassPlayButton
          size="sm"
          material="canvas"
          to={play}
          aria-label={`Play ${name}`}
          data-beside
          onClick={onNavigate}
        />
      ) : null}
      {open ? <div className="mf-version-detail">{children}</div> : null}
    </li>
  );
}
