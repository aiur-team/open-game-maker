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
  canvasDiagnostics: canvas('<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>', 2),
};
