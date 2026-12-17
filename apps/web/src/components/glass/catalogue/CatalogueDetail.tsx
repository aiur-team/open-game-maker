import type { ReactNode } from 'react';
import { GlassButton } from '../Glass';
import { GlassPinnedNav } from '../GlassPinnedNav';
import './catalogue-detail.css';

/** The approved catalogue detail frame; the caller supplies navigation and the selected player. */
export function CatalogueDetail({
  title,
  subtitle,
  onBack,
  onFlag,
  overlay = false,
  children,
}: {
  title: string;
  subtitle?: string;
  onBack(): void;
  onFlag?(): void;
  overlay?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`ogm-catalogue-detail${overlay ? ' ogm-catalogue-detail-overlay' : ''}`}>
      <GlassPinnedNav className="ogm-catalogue-detail-header">
        <GlassButton aria-label="Back" onClick={onBack}>
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </GlassButton>
        <div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <GlassButton aria-label="Useful for a game" onClick={onFlag} disabled={!onFlag}>
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
          </svg>
        </GlassButton>
      </GlassPinnedNav>
      <div className="ogm-catalogue-detail-content">{children}</div>
    </div>
  );
}
