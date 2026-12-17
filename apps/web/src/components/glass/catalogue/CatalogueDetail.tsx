import type { ReactNode } from 'react';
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
    <div className={`ogm-catalogue-detail g cat${overlay ? ' ogm-catalogue-detail-overlay' : ''}`}>
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="top ogm-catalogue-detail-header" data-over={overlay ? 'map' : undefined}>
        <button type="button" className="gb round" aria-label="Back" onClick={onBack}>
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
        </button>
        <div>
          <h1 className="h1">{title}</h1>
          {subtitle && <div className="sub">{subtitle}</div>}
        </div>
        <button type="button" className="gb round" aria-label="Useful for a game" onClick={onFlag} disabled={!onFlag}>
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
        </button>
      </header>
      <div className="ogm-catalogue-detail-content">{children}</div>
    </div>
  );
}
