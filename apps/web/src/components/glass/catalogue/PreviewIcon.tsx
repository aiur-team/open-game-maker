import type { ReactNode } from 'react';

/** Icons copied from the approved catalogue artboards. */
export function PreviewIcon({
  name,
}: {
  name: 'zoom-in' | 'zoom-out' | 'loop' | 'turn' | 'play' | 'pause' | 'swap' | 'add' | 'undo' | 'check' | 'compare';
}) {
  let path: ReactNode;
  switch (name) {
    case 'zoom-in':
    case 'zoom-out':
      path = (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path d={name === 'zoom-in' ? 'M16 16l4.5 4.5M8 11h6M11 8v6' : 'M16 16l4.5 4.5M8 11h6'} />
        </>
      );
      break;
    case 'loop':
      path = <path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" />;
      break;
    case 'turn':
      path = <path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" />;
      break;
    case 'swap':
      path = <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />;
      break;
    case 'compare':
      path = (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M12 3v18" />
        </>
      );
      break;
    case 'add':
      path = <path d="M12 5v14M5 12h14" />;
      break;
    case 'undo':
      path = <path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />;
      break;
    case 'check':
      path = <path d="M5 12.5l4.5 4.5L19 7" />;
      break;
    case 'play':
      path = <path d="M6.5 5v14l11-7z" fill="currentColor" stroke="none" />;
      break;
    case 'pause':
      path = <path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z" fill="currentColor" stroke="none" />;
      break;
  }
  return (
    <svg
      viewBox={name.startsWith('zoom') ? '0.5 0.5 24 24' : '0 0 24 24'}
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}
