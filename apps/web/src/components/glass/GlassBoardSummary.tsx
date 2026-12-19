import type { ReactNode } from 'react';

import { GlassBoardButton } from './GlassBoard';
import './board-summary.css';

/* New Game "Start with", copied from docs/design/ux-canvas/project/NgSummary.dc.html:18. The drawings are the board's
   own: CatalogueIcon's sprite and animation differ, and it shifts music and sfx to centre them in round buttons. */
const COUNT_ICONS = {
  sprite: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9 9h2v2H9zM13 13h2v2h-2z" />
    </>
  ),
  map: (
    <>
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
      <path d="M9 4v14M15 6v14" />
    </>
  ),
  animation: (
    <>
      <circle cx="14" cy="4.5" r="2" />
      <path d="M8 21l3-6 3 2v5M6 12l3-4h5l3 4 3 1M11 15l-1-7" />
    </>
  ),
  model: (
    <>
      <path d="M12 2l9 5v10l-9 5-9-5V7z" />
      <path d="M3 7l9 5 9-5M12 12v10" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
    </>
  ),
  sfx: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9z" />
      <path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" />
    </>
  ),
} as const;

const thumb = (
  <>
    <path d="M7 11v9H4v-9z" />
    <path d="M7 11l4-8c1.4 0 2.5 1.1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.4l-1.4 7A2 2 0 0 1 17.3 20H7" />
  </>
);

function BoardIcon({
  size = 18,
  strokeWidth = 2,
  children,
}: {
  size?: number;
  strokeWidth?: number;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const choiceIcon = (choice: 'want' | 'avoid') =>
  choice === 'want' ? thumb : <g transform="rotate(180 12 12)">{thumb}</g>;

export function GlassAssetCount({
  label,
  icon,
  count,
}: {
  label: string;
  icon: keyof typeof COUNT_ICONS;
  count: number;
}) {
  return (
    <div className="cnt-t" role="listitem" aria-label={`${label}: ${count}`}>
      <BoardIcon>{COUNT_ICONS[icon]}</BoardIcon>
      <b>{count}</b>
    </div>
  );
}

/** One choice's rows under its thumb and count. */
export function GlassSummaryRows({
  choice,
  count,
  children,
}: {
  choice: 'want' | 'avoid';
  count: number;
  children: ReactNode;
}) {
  const label = choice === 'want' ? 'Wanted' : 'Not wanted';
  return (
    <section className="rows" aria-label={label}>
      <h2 className="lbl" aria-label={`${count} ${label.toLowerCase()}`}>
        <BoardIcon size={14} strokeWidth={2.4}>
          {choiceIcon(choice)}
        </BoardIcon>
        {count}
      </h2>
      {children}
    </section>
  );
}

export function GlassSummaryRow({
  title,
  detail,
  image,
  pixel,
  usedInCount = 0,
  choice,
  onEdit,
}: {
  title: string;
  detail?: string;
  image?: string;
  /** Pixel art is shown whole and unsmoothed, as the board's `img.px`. */
  pixel?: boolean;
  usedInCount?: number;
  choice: 'want' | 'avoid';
  onEdit(): void;
}) {
  return (
    <GlassBoardButton className={choice === 'want' ? 'row srow' : 'row srow no'} onClick={onEdit}>
      {image && (
        <span className="th">
          <img src={image} alt="" className={pixel ? 'px' : undefined} />
        </span>
      )}
      <span className="grow">
        <span className="t">{title}</span>
        {detail && <span className="s">{detail}</span>}
      </span>
      {usedInCount > 0 && (
        <span className="ngames st" aria-label={`Used in ${usedInCount} ${usedInCount === 1 ? 'game' : 'games'}`}>
          {usedInCount}
        </span>
      )}
      <BoardIcon>{choiceIcon(choice)}</BoardIcon>
    </GlassBoardButton>
  );
}
