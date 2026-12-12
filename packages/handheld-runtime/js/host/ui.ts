import { TOUCH_ICON_SVG } from '../../../contracts/src/touch-icons.js';
import type { OverlayCommand } from './native.js';

const glyphs: Record<string, readonly number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [31, 4, 4, 4, 4, 4, 31],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 16, 30, 1, 1, 30],
  '6': [14, 16, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 1, 14],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
};

export const pauseItems = ['Resume', 'Restart', 'Quit to library'] as const;

type Surface = 'playing' | 'paused' | 'flushing' | 'sleeping' | 'loading' | 'crashed';
type Position = 'east' | 'south';
type Point = readonly [number, number];
type LineIcon = 'confirm' | 'back' | 'pause';

/** Rasterize the shared icons from their move and line commands. */
function iconPixels(icon: LineIcon): Point[] {
  const path = TOUCH_ICON_SVG[icon].match(/<path d="([^"]+)"/)?.[1] ?? '';
  const parts = path.match(/[MmLlVv]|-?\d+/g) ?? [];
  const pixels = new Map<number, Point>();
  let op = 'M';
  let x = 0;
  let y = 0;
  for (let index = 0; index < parts.length;) {
    if (/^[MmLlVv]$/.test(parts[index]!)) op = parts[index++]!;
    const relative = op === op.toLowerCase();
    const vertical = op === 'V' || op === 'v';
    const nextX = vertical ? x : Number(parts[index++]) + (relative ? x : 0);
    const nextY = Number(parts[index++]) + (relative ? y : 0);
    if (op !== 'M' && op !== 'm') {
      const count = Math.ceil(Math.max(Math.abs(nextX - x), Math.abs(nextY - y)) / 16);
      for (let step = 0; step <= count; step++) {
        const ratio = step / Math.max(1, count);
        const column = Math.round((x + (nextX - x) * ratio) / 16);
        const row = Math.round((y + (nextY - y) * ratio) / 16);
        pixels.set(row * 17 + column, [column, row]);
      }
    }
    if (op === 'M') op = 'L';
    else if (op === 'm') op = 'l';
    x = nextX;
    y = nextY;
  }
  return [...pixels.values()];
}

const icons = { confirm: iconPixels('confirm'), back: iconPixels('back'), pause: iconPixels('pause') };

export function overlayCommands(
  width: number,
  height: number,
  {
    surface,
    selected,
    notice,
    started,
    confirm,
    pauseHint,
  }: { surface: Surface; selected: number; notice?: string; started: boolean; confirm: Position; pauseHint: boolean },
): OverlayCommand[] {
  const list: OverlayCommand[] = [];
  const fill = (x: number, y: number, w: number, h: number, rgba: number) => list.push({ x, y, w, h, rgba });
  const ink = 0xfff6f7fa;
  const muted = 0xffb7c0d1;

  function icon(kind: keyof typeof icons, left: number, top: number) {
    for (const [x, y] of icons[kind]) fill(left + x, top + y, 1, 1, ink);
  }

  function faceBadge(left: number, top: number, position: Position) {
    fill(left + 4, top, 3, 3, muted);
    fill(left, top + 4, 3, 3, muted);
    fill(left + 8, top + 4, 3, 3, position === 'east' ? ink : muted);
    fill(left + 4, top + 8, 3, 3, position === 'south' ? ink : muted);
  }

  function text(value: string, center: number, top: number, scale: number, color = ink) {
    const letters = value.toUpperCase().slice(0, 28);
    const start = Math.floor(center - ((letters.length * 6 - 1) * scale) / 2);
    for (const [index, character] of [...letters].entries()) {
      const rows = glyphs[character] ?? [];
      for (const [y, row] of rows.entries()) {
        for (let x = 0; x < 5; x += 1) {
          if (row & (16 >> x)) fill(start + (index * 6 + x) * scale, top + y * scale, scale, scale, color);
        }
      }
    }
  }

  const center = Math.floor(width / 2);
  if (surface === 'sleeping') return list;
  if (surface === 'playing' && pauseHint) {
    fill(width - 25, 5, 20, 20, 0xe6252e42);
    icon('pause', width - 23, 7);
  }
  if (surface === 'paused' || surface === 'crashed') {
    const left = Math.max(8, center - 114);
    const panelWidth = width - left * 2;
    const top = Math.max(8, Math.floor((height - 162) / 2));
    fill(0, 0, width, height, 0x86090b13);
    fill(left, top, panelWidth, 162, 0xff202737);
    fill(left, top, panelWidth, 1, 0xff6e7f9b);
    text(surface === 'paused' ? 'Paused' : started ? 'Something went wrong' : 'Could not start', center, top + 16, 1);
    const entries = surface === 'paused' ? pauseItems : ['Back to library'];
    for (const [index, label] of entries.entries()) {
      const y = top + 37 + index * 31;
      const focused = surface === 'crashed' || index === selected;
      fill(left + 14, y, panelWidth - 28, 24, focused ? 0xff3465aa : 0xff2e374b);
      text(label, center, y + 8, 1);
      if (focused) {
        icon('confirm', left + 23, y + 4);
        faceBadge(left + panelWidth - 35, y + 7, confirm);
      }
    }
    text('Back', center, top + 140, 1, muted);
    icon('back', center - 34, top + 135);
    faceBadge(center + 21, top + 138, confirm === 'east' ? 'south' : 'east');
  }
  if (surface === 'loading' || surface === 'flushing' || notice) {
    const label = notice ?? (surface === 'flushing' ? 'Saving' : 'Loading');
    const pillWidth = Math.min(width - 16, Math.max(108, label.length * 6 + 18));
    const y = Math.max(8, height - 35);
    fill(center - Math.floor(pillWidth / 2), y, pillWidth, 22, 0xe6252e42);
    text(label, center, y + 7, 1);
  }
  return list;
}
