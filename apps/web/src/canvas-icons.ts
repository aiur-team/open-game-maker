// The UX canvas's own line glyphs (docs/design/ux-canvas/project/Report*.dc.html: 24-unit paths, 18 px in a .orb), for
// screens ported from a canvas board. Drawn on the 256 grid like the rest of ICONS (icons.ts merges them in).
const canvas = (body: string, stroke: number) =>
  `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="scale(10.667)" stroke-width="${stroke}">${body}</g></svg>`;

export const CANVAS_ICONS: Record<string, string> = {
  canvasClose: canvas('<path d="M6 6l12 12M18 6 6 18"/>', 2.2),
  canvasNext: canvas('<path d="m9 18 6-6-6-6"/>', 2),
  canvasOpen: canvas('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 2),
  canvasGames: canvas(
    '<rect x="3" y="5" width="8" height="6" rx="1"/><rect x="13" y="5" width="8" height="6" rx="1"/><rect x="3" y="13" width="8" height="6" rx="1"/><rect x="13" y="13" width="8" height="6" rx="1"/>',
    2,
  ),
};
