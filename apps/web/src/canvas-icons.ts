// The UX canvas's own line glyphs (docs/design/ux-canvas/project/Report*.dc.html: 24-unit paths, 18 to 22 px in a .orb), for
// screens ported from a canvas board. Drawn on the 256 grid like the rest of ICONS (icons.ts merges them in).
const canvas = (body: string, stroke: number) =>
  `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="scale(10.667)" stroke-width="${stroke}">${body}</g></svg>`;

export const CANVAS_ICONS: Record<string, string> = {
  canvasClose: canvas('<path d="M6 6l12 12M18 6 6 18"/>', 2.2),
  canvasNext: canvas('<path d="m9 18 6-6-6-6"/>', 2),
  canvasArchive: canvas(
    '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    2,
  ),
  canvasApprove: canvas('<path d="M20 6 9 17l-5-5"/>', 2.4),
  canvasPlay: canvas('<path d="M7 4.5v15L19 12Z"/>', 2),
  canvasLogs: canvas(
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    2,
  ),
  canvasTask: canvas(
    '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M9 12h6M9 16h6"/>',
    2,
  ),
  canvasChat: canvas('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>', 2),
};
