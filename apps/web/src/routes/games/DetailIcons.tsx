import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { tagArtwork } from './types';

// Line icons copied from the opened-game boards' tag pills
// (docs/design/ux-canvas/project/GamesOpen.dc.html:152, GamesOpenPlayer.dc.html:152).
const BOARD_ICONS: Record<string, ReactNode> = {
  puzzle: <path d="M9 4h6v4h4v6h-4v6H9v-6H5V8h4z" />,
  versus: <path d="M5 19 19 5M5 5l14 14" />,
  online: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" />
    </>
  ),
};

/** A detail tag's icon: the board's line icon where the board draws one, else the shared tag artwork. */
export function DetailTagIcon({ tag }: { tag: string }) {
  if (!Object.hasOwn(BOARD_ICONS, tag)) return <Icon name={tagArtwork(tag)} uncentred />;
  return (
    <span className="icon">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {BOARD_ICONS[tag]}
      </svg>
    </span>
  );
}

/** The boards' play triangle, filled (Kevin 2026-12-18). */
export const PlaysIcon = () => (
  <span className="icon">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  </span>
);
