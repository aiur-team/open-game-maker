import type { ReactNode } from 'react';

import type { EditorIcon as EditorIconName } from '@ogm/contracts/browser';

/* Line art copied from the approved Editor v2 boards (docs/design/ux-canvas/project/V2*.dc.html). */
const art = {
  'swords-crossed': (
    <path d="M4 4l11 11M4 4h4M4 4v4M20 4 9 15M20 4h-4M20 4v4M6 18l-2 2M18 18l2 2M7 13l4 4M17 13l-4 4" />
  ),
  'map-folded': (
    <>
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
      <path d="M9 4v14M15 6v14" />
    </>
  ),
  'music-note': (
    <>
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 9.5 4.3 4.3 0 0 1 17.5 18z" />
    </>
  ),
  rain: (
    <>
      <path d="M7 14a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 5.5 4.3 4.3 0 0 1 17.5 14z" />
      <path d="M8 17.5l-1 3M12.5 17.5l-1 3M17 17.5l-1 3" />
    </>
  ),
  bulb: (
    <>
      <path d="M9 17c0-2-3-3.5-3-7a6 6 0 0 1 12 0c0 3.5-3 5-3 7zM9.5 20.5h5" />
    </>
  ),
  focus: (
    <>
      <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  leaf: (
    <>
      <path d="M5 19C5 9 11 5 20 4c0 9-4 15-13 14M5 21c1-6 4-9 9-11" />
    </>
  ),
  route: (
    <>
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" />
    </>
  ),
  dice: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="9" cy="9" r="1.2" />
      <circle cx="15" cy="15" r="1.2" />
      <circle cx="15" cy="9" r="1.2" />
      <circle cx="9" cy="15" r="1.2" />
    </>
  ),
  shuffle: (
    <>
      <path d="M4 7h3c5 0 5 10 10 10h3M4 17h3c1.6 0 2.7-1 3.5-2.4M13.5 9.4C14.3 8 15.4 7 17 7h3" />
      <path d="M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5" />
    </>
  ),
  split: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M12 3v18M15 9h2.5M15 12h2.5M15 15h2.5" />
    </>
  ),
  sliders: <path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h2m4 0h10M9 4v4m8 2v4m-7 2v4" />,
  monster: (
    <>
      <path d="M12 3a7 7 0 0 0-7 7c0 2.4 1.2 4.2 3 5.3V19h8v-3.7c1.8-1.1 3-2.9 3-5.3a7 7 0 0 0-7-7z" />
      <circle cx="9.5" cy="11" r="1.4" />
      <circle cx="14.5" cy="11" r="1.4" />
      <path d="M10 19v2M14 19v2" />
    </>
  ),
  flask: (
    <>
      <path d="M10 3h4M10 3v5L5.5 17a2 2 0 0 0 1.8 3h9.4a2 2 0 0 0 1.8-3L14 8V3" />
      <path d="M8 14h8" />
    </>
  ),
  bricks: (
    <>
      <path d="M3 5h18v14H3z" />
      <path d="M3 10h18M3 15h18M9 5v5M15 10v5M9 15v4" />
    </>
  ),
  spikes: (
    <>
      <path d="M3 19h18" />
      <path d="M5 19l2-7 2 7M10 19l2-9 2 9M15 19l2-7 2 7" />
    </>
  ),
  games: <path d="M15 5l-7 7 7 7" />,
  play: <path d="M8 5.5v13l11-6.5z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  again: (
    <>
      <path d="M4 12a8 8 0 1 1 2.3 5.7" />
      <path d="M4 20v-5h5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  step: <path d="M6 5.5v13l9-6.5zM18.5 5.5v13" />,
  'edit-mode': <path d="M4 20h4L19 9l-4-4L4 16z" />,
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
    </>
  ),
  redo: (
    <>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H9a5 5 0 0 0 0 10h3" />
    </>
  ),
  select: <path d="M5 3l14 8-6 2-2 6z" />,
  several: (
    <>
      <path d="M4 3l11.5 6.5-5 1.7-1.7 5z" />
      <path d="M18 14v7M14.5 17.5h7" />
    </>
  ),
  hand: (
    <>
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12" />
      <path d="M11 11.5V4a1.5 1.5 0 0 1 3 0v8" />
      <path d="M14 11.5V5.5a1.5 1.5 0 0 1 3 0V13" />
      <path d="M17 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-2.7L4.3 14.4a1.5 1.5 0 0 1 2.4-1.8L8 14" />
    </>
  ),
  trash: <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  edit: (
    <>
      <path d="M11 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6" />
      <path d="M18 3l3 3-9 9H9v-3z" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  brush: <path d="M18 3l3 3-9 9-3-3zM9 12l-4 1-2 8 8-2 1-4" />,
  /* Of the game itself (prototypes/ui/editor-properties). */
  star: (
    <path
      fill="currentColor"
      stroke="none"
      d="M12 3l2.6 5.9 6.4.6-4.8 4.2 1.4 6.3L12 16.7 6.4 20l1.4-6.3L3 9.5l6.4-.6z"
    />
  ),
  bars: <path d="M5 10v4M9.7 6v12M14.3 8.5v7M19 5v14" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  /* A stepper's are shorter (V2PlaceEdit). */
  'step-more': <path d="M12 6v12M6 12h12" />,
  'step-less': <path d="M6 12h12" />,
  duplicate: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 7.7-1.5" />
    </>
  ),
  more: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <path d="M16.5 13.5v6M13.5 16.5h6" />
    </>
  ),
  up: <path d="M6 15l6-6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  left: <path d="M15 18l-6-6 6-6" />,
  right: <path d="M9 18l6-6-6-6" />,
  crumb: <path d="M9 5l7 7-7 7" />,
  safe: (
    <>
      <path d="M12 3l7.5 2.6V11c0 4.7-3 8.1-7.5 10-4.5-1.9-7.5-5.3-7.5-10V5.6z" />
      <path d="M12 15.3l-2.9-2.8a1.85 1.85 0 0 1 2.9-2.3 1.85 1.85 0 0 1 2.9 2.3z" />
    </>
  ),
  still: <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />,
  /* To look at a line in the game, and a recording that is not heard (prototypes/ui/editor-words). */
  eye: (
    <>
      <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  silent: (
    <>
      <path d="M5 9.5v5h3.2L13 18.5v-13L8.2 9.5z" />
      <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />
    </>
  ),
  unseen: (
    <>
      <path d="M10.6 6.2A9.6 9.6 0 0 1 12 6c5.5 0 9 6 9 6a16 16 0 0 1-2.7 3.3M6.3 7.7A15.5 15.5 0 0 0 3 12s3.5 6 9 6a9 9 0 0 0 4-.9" />
      <path d="M10 10a2.8 2.8 0 0 0 4 4M4 4l16 16" />
    </>
  ),
} satisfies Record<EditorIconName, ReactNode> & Record<string, ReactNode>;

/** The boards' line art: every icon a game may declare (`EDITOR_ICONS`) and the editor's own. */
export function EditorIcon({
  name,
  size = 22,
  stroke = 2,
  className,
}: {
  name: keyof typeof art;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {art[name]}
    </svg>
  );
}
