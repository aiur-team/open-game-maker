import type { ReactNode } from 'react';

const paths: Record<string, ReactNode> = {
  sprite: <path d="M9 3h6v2h2v6h-2v2h2v4h-2v4h-2v-4h-2v4H9v-4H7v-4h2v-2H7V5h2zM10 7v2M14 7v2" />,
  tile: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
    </>
  ),
  sheet: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 3v18M3 12h18" />
    </>
  ),
  model: (
    <>
      <path d="M12 2l9 5v10l-9 5-9-5V7z" />
      <path d="M3 7l9 5 9-5M12 12v10" />
    </>
  ),
  animation: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 5v14M17 5v14M10.5 9.5l4 2.5-4 2.5z" />
    </>
  ),
  map: (
    <>
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
      <path d="M9 4v14M15 6v14" />
    </>
  ),
  effect: <path d="M12 2l2 5.5 5.5-2-2.5 5 5 2.5-5.5 1.5 1.5 5.5-5-3-3 5-1-5.5-5.5 1 3.5-4.5L2 9l5.5-.5L7 3z" />,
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
  voice: (
    <>
      <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
      <path d="M9 9v3M12 8v5M15 9v3" />
    </>
  ),
  'ui-kit': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M8 13h8M8 16h5" />
    </>
  ),
  Credit: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  'In-game': (
    <>
      <rect x="2" y="7" width="20" height="11" rx="5" />
      <path d="M7 11v3M5.5 12.5h3M15 12h.01M18 13h.01" />
    </>
  ),
  ai: <path d="M12 5.5l1.8 4.7 4.7 1.8-4.7 1.8L12 18.5l-1.8-4.7-4.7-1.8 4.7-1.8z" />,
  // Kevin, 2026-12-20: show or hide the logo over a background, an eye and a crossed-out eye.
  eye: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  // Kevin, 2026-12-20: "fix eye icon, looks broken here": the same whole eye as `eye`, struck through once.
  eyeOff: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 4l16 16" />
    </>
  ),
  NoAI: (
    <>
      <path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z" />
      <path d="M4 20L20 4" />
    </>
  ),
  Reference: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  forward: <path d="M5 12h14M13 6l6 6-6 6" strokeWidth={2.4} />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M5 12h14M13 6l6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  adjust: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  filter: <path d="M4 5h16l-6 7.5V19l-4 1.5v-8z" />,
  art: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.6-1-2.6 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" />
      <circle cx="7.5" cy="11" r="1" />
      <circle cx="10" cy="7" r="1" />
      <circle cx="15" cy="7.5" r="1" />
    </>
  ),
  audio: (
    <>
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <rect x="3" y="14" width="4" height="7" rx="1.5" />
      <rect x="17" y="14" width="4" height="7" rx="1.5" />
    </>
  ),
  'ui-sound': (
    <>
      <rect x="3" y="7" width="11" height="10" rx="3" />
      <path d="M17.5 9.5a3.5 3.5 0 0 1 0 5M20 7a7 7 0 0 1 0 10" />
    </>
  ),
  font: <path d="M4 20l6-16h1l6 16M7 14h7M19 13v7M17 15.5a2.5 2.5 0 0 1 4 0" />,
  // NgLogo draws its Back chevron without the shared back icon's half-unit centring.
  fontTitle: <path d="M5 6V4h14v2M12 4v16M9 20h6" />,
  fontText: <path d="M4 6h16M4 10h16M4 14h16M4 18h10" />,
  pack: <path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M7 12h10" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  layers: <path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" />,
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="6" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="18" cy="12" r="1.8" />
    </g>
  ),
  chevronRight: <path d="M9 5l7 7-7 7" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  sort: <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />,
  // Kevin, 2026-12-25: bulk select shows "like 3 list items and 3 dots next to it".
  'select-several': (
    <>
      <path d="M10 6h10M10 12h10M10 18h10" />
      <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth={3} />
    </>
  ),
  'pack-order': <path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M14 6h7M14 12h5M14 18h3" />,
  camera: (
    <>
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  /* `message` where the board puts it in a tile's review circle. */
  review: (
    <path
      d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"
      transform="translate(0 .5)"
    />
  ),
  message: <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8h.01" />
    </>
  ),
  /* AssetBrowser.dc.html:114-115, on a track's cover. */
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />,
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </g>
  ),
  like: (
    <>
      <path d="M7 11v9H4v-9z" />
      <path d="M7 11l4-8c1.4 0 2.5 1.1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.4l-1.4 7A2 2 0 0 1 17.3 20H7" />
    </>
  ),
  dislike: (
    <>
      <path d="M17 13V4h3v9z" />
      <path d="M17 13l-4 8c-1.4 0-2.5-1.1-2.5-2.5V15H5.3a2 2 0 0 1-2-2.4l1.4-7A2 2 0 0 1 6.7 4H17" />
    </>
  ),
};
export const catalogueIconNames = Object.keys(paths);

/* Drawings whose bounds miss the middle of the 24 grid; the viewBox moves to meet them. */
const centre: Record<string, [number, number]> = {
  music: [-0.5, 0],
  sfx: [1, 0],
  voice: [0, 0.5],
  Credit: [0, 0.5],
  'In-game': [0, 0.5],
  NoAI: [0, -0.5],
  search: [0.5, 0.5],
  back: [-0.5, 0],
  'ui-sound': [0.5, 0],
  font: [0.5, 0],
  layers: [0, -1.5],
  chevronRight: [0.5, 0],
  message: [0, 0.5],
};
/** `asDrawn` keeps the board's own place for an icon beside a label; alone in a circle an icon is centred (#2190). */
export function CatalogueIcon({ name, size = 18, asDrawn }: { name: string; size?: number; asDrawn?: boolean }) {
  const [x, y] = (!asDrawn && centre[name]) || [0, 0];
  return (
    <svg
      viewBox={`${x} ${y} 24 24`}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.sprite}
    </svg>
  );
}
