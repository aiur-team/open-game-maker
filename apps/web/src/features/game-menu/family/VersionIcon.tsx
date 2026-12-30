/** The icons of the Versions boards' buttons (docs/design/ux-canvas/project/Versions*.dc.html), drawn as there. */
const PATHS = {
  publish: 'M12 16V5M7 10l5-5 5 5M5 19h14',
  plus: 'M12 5v14M5 12h14',
  rollback: 'M4 9h11a5 5 0 0 1 0 10h-4M8 5L4 9l4 4',
  merge: 'M7 4v16M7 8c0 6 10 3 10 9M14 14l3 3 3-3',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
} as const;

export const VersionIcon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={PATHS[name]} />
  </svg>
);

/** "Playable" on the switch above the list: an outline, unlike the Play buttons. */
export const PlayableIcon = () => (
  <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" aria-hidden="true">
    <path d="M88 56v144l112-72Z" />
  </svg>
);
