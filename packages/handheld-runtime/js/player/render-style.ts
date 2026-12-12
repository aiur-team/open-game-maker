import type { MiniContext } from '../../../sdk/src/mini/shim.js';

export const palette = {
  night: '#0f0e16',
  ink: '#f2ead6',
  muted: '#c4beb0',
  dark: '#1d1b16',
  cardFill: 'rgba(14,13,20,0.30)',
  cardFillHi: 'rgba(14,13,20,0.42)',
  rowDivider: 'rgba(242,234,214,0.09)',
  focus: '#6fd6b4',
  green: '#94d742',
  red: '#e0453e',
  yellow: '#ffbf32',
  soft: '#5a5566',
} as const;

export type Fill = (x: number, y: number, w: number, h: number, color: string) => void;
type Point = readonly [number, number];

export function playerShapes(ctx: MiniContext) {
  const fill: Fill = (x, y, w, h, color) => {
    if (w <= 0 || h <= 0) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };

  function cornerInset(radius: number, offset: number) {
    return offset >= radius ? 0 : Math.round(radius - Math.sqrt(radius ** 2 - (radius - offset - 0.5) ** 2));
  }

  function round(x: number, y: number, w: number, h: number, radius: number, color: string) {
    const r = Math.min(radius, Math.floor(w / 2), Math.floor(h / 2));
    if (r <= 0) {
      fill(x, y, w, h, color);
      return;
    }
    fill(x, y + r, w, h - r * 2, color);
    ctx.fillStyle = color;
    for (let offset = 0; offset < r; offset += 1) {
      const inset = cornerInset(r, offset);
      ctx.fillRect(x + inset, y + offset, w - inset * 2, 1);
      ctx.fillRect(x + inset, y + h - offset - 1, w - inset * 2, 1);
    }
  }

  function outline(x: number, y: number, w: number, h: number, radius: number, stroke: number, color: string) {
    const outerRadius = Math.min(radius, Math.floor(w / 2), Math.floor(h / 2));
    const innerRadius = Math.max(0, outerRadius - stroke);
    for (let offset = 0; offset < h; offset += 1) {
      const edge = Math.min(offset, h - offset - 1);
      const outer = cornerInset(outerRadius, edge);
      if (edge < stroke) {
        fill(x + outer, y + offset, w - outer * 2, 1, color);
      } else {
        const inner = stroke + cornerInset(innerRadius, edge - stroke);
        fill(x + outer, y + offset, inner - outer, 1, color);
        fill(x + w - inner, y + offset, inner - outer, 1, color);
      }
    }
  }

  /** Glass list fill and shallow gloss for the Mini's integer canvas. */
  function libraryCard(x: number, y: number, w: number, h: number, unit: number) {
    const radius = Math.min(Math.round(16 / unit), Math.floor(w / 2), Math.floor(h / 2));
    round(x, y, w, h, radius, palette.cardFill);
    for (let offset = 0; offset < Math.ceil(h * 0.8); offset += 1) {
      const at = offset / h;
      const opacity = at < 0.45 ? 0.1 - (0.08 * at) / 0.45 : (0.02 * (0.8 - at)) / 0.35;
      const inset = cornerInset(radius, Math.min(offset, h - offset - 1));
      fill(x + inset, y + offset, w - inset * 2, 1, `rgba(255,255,255,${opacity.toFixed(4)})`);
    }
    outline(x, y, w, h, radius, 1, 'rgba(242,234,214,0.18)');
  }

  function focusLibraryRow(x: number, y: number, w: number, h: number, unit: number) {
    const radius = Math.round(16 / unit);
    round(x, y, w, h, radius, palette.cardFillHi);
    outline(x, y, w, h, radius, Math.round(3 / unit), palette.focus);
  }

  function card(x: number, y: number, w: number, h: number, focus: boolean, unit: number) {
    const u = (px: number) => Math.max(1, Math.round(px / unit));
    const radius = u(16);
    const rim = focus ? u(3) : 1;
    if (focus) round(x - rim, y - rim, w + rim * 2, h + rim * 2, radius + rim, palette.focus);
    round(x, y, w, h, radius, focus ? '#4b454b' : 'rgba(242,234,214,0.18)');
    round(x + 1, y + 1, w - 2, h - 2, radius - 1, focus ? '#3d3742' : 'rgba(14,13,20,0.72)');
    // A shallow top gloss keeps the fine rim readable on the dimmest parts of the backdrop.
    fill(x + radius, y + 1, w - radius * 2, 1, focus ? '#686067' : 'rgba(255,255,255,0.20)');
    fill(x + radius, y + h - 1, w - radius * 2, 1, focus ? '#665962' : 'rgba(242,234,214,0.22)');
  }

  function path(points: readonly Point[], x: number, y: number, size: number, color: string, stroke = 2) {
    const project = (coordinate: number) => Math.round((coordinate * size) / 24);
    const lineWidth = Math.max(1, project(stroke));
    ctx.fillStyle = color;
    for (let part = 1; part < points.length; part += 1) {
      const [x1, y1] = points[part - 1]!;
      const [x2, y2] = points[part]!;
      const dx = project(x2) - project(x1);
      const dy = project(y2) - project(y1);
      const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
      for (let step = 0; step <= steps; step += 1) {
        const px = x + project(x1) + Math.round((dx * step) / steps);
        const py = y + project(y1) + Math.round((dy * step) / steps);
        ctx.fillRect(px - Math.floor(lineWidth / 2), py - Math.floor(lineWidth / 2), lineWidth, lineWidth);
      }
    }
  }

  function disc(x: number, y: number, radius: number, color: string) {
    round(x - radius, y - radius, radius * 2 + 1, radius * 2 + 1, radius, color);
  }

  return { fill, round, card, libraryCard, focusLibraryRow, path, disc };
}

export type PlayerShapes = ReturnType<typeof playerShapes>;
export type PlayerIcon =
  'game' | 'update' | 'settings' | 'sync' | 'wifi' | 'off' | 'chevron' | 'paired' | 'dpad' | 'delete' | 'done';

const iconPaths: Record<PlayerIcon, readonly (readonly Point[])[]> = {
  game: [
    [
      [3, 8],
      [6, 5],
      [18, 5],
      [21, 8],
      [23, 16],
      [21, 18],
      [18, 18],
      [15, 15],
      [9, 15],
      [6, 18],
      [3, 18],
      [1, 16],
      [3, 8],
    ],
    [
      [5, 11],
      [11, 11],
    ],
    [
      [8, 8],
      [8, 14],
    ],
    [
      [15, 10],
      [16, 10],
    ],
    [
      [18, 12],
      [19, 12],
    ],
  ],
  update: [
    [
      [4, 11],
      [6, 7],
      [10, 5],
      [15, 5],
      [18, 8],
    ],
    [
      [18, 3],
      [18, 8],
      [13, 8],
    ],
    [
      [20, 13],
      [18, 17],
      [14, 19],
      [9, 19],
      [6, 16],
    ],
    [
      [6, 21],
      [6, 16],
      [11, 16],
    ],
  ],
  settings: [
    [
      [12, 8],
      [15, 9],
      [16, 12],
      [15, 15],
      [12, 16],
      [9, 15],
      [8, 12],
      [9, 9],
      [12, 8],
    ],
    [
      [12, 2],
      [12, 5],
    ],
    [
      [12, 19],
      [12, 22],
    ],
    [
      [2, 12],
      [5, 12],
    ],
    [
      [19, 12],
      [22, 12],
    ],
    [
      [5, 5],
      [7, 7],
    ],
    [
      [17, 17],
      [19, 19],
    ],
    [
      [17, 7],
      [19, 5],
    ],
    [
      [5, 19],
      [7, 17],
    ],
  ],
  sync: [
    [
      [7, 4],
      [7, 19],
    ],
    [
      [3, 15],
      [7, 19],
      [11, 15],
    ],
    [
      [17, 20],
      [17, 5],
    ],
    [
      [13, 9],
      [17, 5],
      [21, 9],
    ],
  ],
  wifi: [
    [
      [2, 8],
      [7, 5],
      [12, 4],
      [17, 5],
      [22, 8],
    ],
    [
      [5, 12],
      [8, 10],
      [12, 9],
      [16, 10],
      [19, 12],
    ],
    [
      [8, 16],
      [12, 14],
      [16, 16],
    ],
    [
      [12, 19],
      [12, 20],
    ],
  ],
  off: [
    [
      [4, 4],
      [20, 20],
    ],
  ],
  chevron: [
    [
      [9, 5],
      [16, 12],
      [9, 19],
    ],
  ],
  paired: [
    [
      [10, 14],
      [12, 16],
      [15, 16],
      [20, 11],
      [20, 8],
      [18, 6],
      [15, 6],
      [13, 8],
    ],
    [
      [14, 10],
      [12, 8],
      [9, 8],
      [4, 13],
      [4, 16],
      [6, 18],
      [9, 18],
      [11, 16],
    ],
  ],
  dpad: [
    [
      [9, 2],
      [15, 2],
      [15, 9],
      [22, 9],
      [22, 15],
      [15, 15],
      [15, 22],
      [9, 22],
      [9, 15],
      [2, 15],
      [2, 9],
      [9, 9],
      [9, 2],
    ],
  ],
  delete: [
    [
      [3, 12],
      [9, 5],
      [21, 5],
      [21, 19],
      [9, 19],
      [3, 12],
    ],
    [
      [11, 9],
      [17, 15],
    ],
    [
      [11, 15],
      [17, 9],
    ],
  ],
  done: [
    [
      [5, 12],
      [10, 17],
      [19, 7],
    ],
  ],
};

export function drawPlayerIcon(
  shapes: PlayerShapes,
  icon: PlayerIcon,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  for (const points of iconPaths[icon]) shapes.path(points, x, y, size, color);
}

export function drawFaceBadge(
  shapes: PlayerShapes,
  x: number,
  y: number,
  size: number,
  active: 'east' | 'south',
  color: string = palette.ink,
) {
  const middle = Math.round(size / 2);
  const radius = Math.max(2, Math.round(size / 8));
  const centers = [
    [middle, radius + 1],
    [size - radius - 1, middle],
    [middle, size - radius - 1],
    [radius + 1, middle],
  ] as const;

  for (const [index, [left, top]] of centers.entries()) {
    shapes.disc(x + left, y + top, radius, color);
    if (index !== (active === 'east' ? 1 : 2)) {
      shapes.disc(x + left, y + top, radius - 1, palette.night);
    }
  }
}
