import type { ReactNode } from 'react';
import { GlassBoardButton } from '../GlassBoard';
import './cat-board.css';
import './catalogue-detail.css';

/** The catalogue detail frame ported from the CatMap and CatAnim boards (lines 17-18); the caller supplies
 * navigation and the selected player. */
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
    /* The boards are dark in every theme: a light theme's dark ink cannot be read on them (#3706). */
    <div
      className={`ogm-catalogue-detail ogm-board cat${overlay ? ' ogm-catalogue-detail-overlay' : ''}`}
      data-ogm-theme="dark"
    >
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="top ogm-catalogue-detail-header" data-over={overlay ? 'map' : undefined}>
        <GlassBoardButton className="gb round" aria-label="Back" onClick={onBack}>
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
        </GlassBoardButton>
        <div>
          <h1 className="h1">{title}</h1>
          {subtitle && <div className="sub">{subtitle}</div>}
        </div>
        <GlassBoardButton className="gb round" aria-label="Useful for a game" onClick={onFlag} disabled={!onFlag}>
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
        </GlassBoardButton>
      </header>
      <div className="ogm-catalogue-detail-content">{children}</div>
    </div>
  );
}
