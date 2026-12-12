import type { MatchRow, PlayerMatchView } from './match.js';
import { drawPlayerIcon, palette, type PlayerShapes } from './render-style.js';

type Align = 'left' | 'center' | 'right';

export interface PlayerMatchPainter {
  shapes: PlayerShapes;
  width: number;
  height: number;
  unit: number;
  u(px: number): number;
  pad: number;
  header: number;
  footer: number;
  row: number;
  gap: number;
  icon: number;
  small: number;
  title: number;
  codeFont: number;
  text(value: string, x: number, y: number, size: number, color?: string, align?: Align, limit?: number): void;
  textWidth(value: string, size: number): number;
}

type Choices = Extract<PlayerMatchView, { kind: 'choices' }>;
type Screen = Exclude<PlayerMatchView, Choices>;
const half = (pixels: number) => Math.floor(pixels / 2);
const roomAvatars = { maker: '#d795e4', player: palette.green, admin: '#74c8ed' } as const;

function matchIcon(
  shapes: PlayerShapes,
  icon: 'solo' | 'online' | 'host' | 'manual',
  x: number,
  y: number,
  size: number,
  color: string,
) {
  const { path } = shapes;
  switch (icon) {
    case 'solo':
      path(
        [
          [8, 6],
          [19, 12],
          [8, 18],
          [8, 6],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [10, 9],
          [15, 12],
          [10, 15],
          [10, 9],
        ],
        x,
        y,
        size,
        color,
      );
      break;
    case 'online':
      path(
        [
          [12, 3],
          [18, 5],
          [21, 12],
          [18, 19],
          [12, 21],
          [6, 19],
          [3, 12],
          [6, 5],
          [12, 3],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [3, 12],
          [21, 12],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [12, 3],
          [9, 7],
          [8, 12],
          [9, 17],
          [12, 21],
          [15, 17],
          [16, 12],
          [15, 7],
          [12, 3],
        ],
        x,
        y,
        size,
        color,
      );
      break;
    case 'host':
      path(
        [
          [12, 5],
          [12, 19],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [5, 12],
          [19, 12],
        ],
        x,
        y,
        size,
        color,
      );
      break;
    case 'manual':
      path(
        [
          [4, 6],
          [20, 6],
          [21, 8],
          [21, 16],
          [20, 18],
          [4, 18],
          [3, 16],
          [3, 8],
          [4, 6],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [7, 13],
          [17, 13],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [7, 10],
          [7, 11],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [12, 10],
          [12, 11],
        ],
        x,
        y,
        size,
        color,
      );
      path(
        [
          [17, 10],
          [17, 11],
        ],
        x,
        y,
        size,
        color,
      );
      break;
  }
}

export function drawPlayerMatchChoices(
  p: PlayerMatchPainter,
  view: Choices,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const { shapes, u, row, small, text, textWidth } = p;
  const gap = u(8);
  const h = row - u(18);
  const top = y + half(height - h);
  const glyph = u(20);
  const rim = Math.max(1, u(3));
  const available = width - gap * (view.choices.length - 1);
  const equalWidth = Math.floor(available / view.choices.length);
  const widths = view.choices.map(({ label }) => Math.max(equalWidth, glyph + gap + textWidth(label, small) + u(12)));
  // Keep the two longer labels intact at 640px by using the solo chip's spare width.
  widths[0] = widths[0]! + available - widths.reduce((total, w) => total + w, 0);
  let left = x;
  for (const [index, choice] of view.choices.entries()) {
    const finalWidth = widths[index]!;
    if (view.focus === index)
      shapes.round(left - rim, top - rim, finalWidth + rim * 2, h + rim * 2, half(h) + rim, palette.focus);
    shapes.round(left, top, finalWidth, h, half(h), 'rgba(255,255,255,0.26)');
    shapes.round(left + 1, top + 1, finalWidth - 2, h - 2, half(h) - 1, palette.cardFillHi);
    const color = choice.unavailable ? palette.muted : palette.ink;
    const combined = Math.min(finalWidth - u(12), glyph + gap + textWidth(choice.label, small));
    const start = left + half(finalWidth - combined);
    const iconY = top + half(h - glyph);
    if (choice.id === 'nearby') drawPlayerIcon(shapes, 'wifi', start, iconY, glyph, color);
    else matchIcon(shapes, choice.id, start, iconY, glyph, color);
    text(choice.label, start + glyph + gap, top + half(h), small, color, 'left', combined - glyph - gap);
    left += finalWidth + gap;
  }
}

function groupRows(p: PlayerMatchPainter, rows: readonly MatchRow[], selected: string | undefined, y: number) {
  if (!rows.length) return;
  const { shapes, pad, row, unit, width, icon, title, small, u, text, textWidth } = p;
  const w = width - pad * 2;
  shapes.libraryCard(pad, y, w, rows.length * row, unit);
  for (const [index, entry] of rows.entries()) {
    const top = y + index * row;
    const center = top + half(row);
    const focus = entry.id === selected;
    if (focus) {
      shapes.focusLibraryRow(pad, top, w, row, unit);
    } else if (index > 0 && rows[index - 1]?.id !== selected) {
      shapes.fill(pad + 1, top, w - 2, 1, palette.rowDivider);
    }
    const iconX = pad + u(10);
    const iconY = center - half(icon);
    const tone = entry.role ? roomAvatars[entry.role] : undefined;
    const tile = entry.icon === 'host' ? palette.green : (tone ?? 'rgba(242,234,214,0.10)');
    const foreground = entry.icon === 'host' || tone ? palette.dark : palette.ink;
    shapes.round(iconX, iconY, icon, icon, entry.icon === 'room' ? half(icon) : u(12), tile);
    const glyph = u(22);
    const gx = iconX + half(icon - glyph);
    const gy = center - half(glyph);
    if (entry.icon === 'room')
      text([...entry.label][0]?.toUpperCase() ?? '?', iconX + half(icon), center, small, foreground, 'center');
    else if (entry.icon === 'reconnect') drawPlayerIcon(shapes, 'update', gx, gy, glyph, foreground);
    else if (entry.icon === 'leave') drawPlayerIcon(shapes, 'off', gx, gy, glyph, foreground);
    else matchIcon(shapes, entry.icon, gx, gy, glyph, foreground);
    const left = iconX + icon + u(14);
    let right = width - pad - u(16);
    if (entry.seats) {
      text(entry.seats, right, center, small, palette.ink, 'right');
      right -= textWidth(entry.seats, small) + u(14);
    }
    if (entry.detail) {
      const limit = half(right - left);
      text(entry.detail, right, center, small, palette.muted, 'right', limit);
      right -= Math.min(limit, textWidth(entry.detail, small)) + u(14);
    }
    text(entry.label, left, center, title, entry.disabled ? palette.muted : palette.ink, 'left', right - left);
  }
}

function waiting(p: PlayerMatchPainter, view: Extract<Screen, { kind: 'waiting' }>) {
  const { shapes, width, height, pad, header, footer, gap, row, u, text, icon, small, title, codeFont, unit } = p;
  const roomWidth = width - 2 * pad;
  const code = [...(view.code ?? '')].slice(0, 12);
  // The signed code tiles can also display the approved longer nearby fingerprint.
  const keyGap = u(code.length > 6 ? 6 : 10);
  const keyWidth = code.length ? Math.min(row - u(4), Math.floor((roomWidth + keyGap) / code.length) - keyGap) : 0;
  const keyHeight = row + u(10);
  const keysWidth = Math.max(0, code.length * (keyWidth + keyGap) - keyGap);
  const seats = view.seats.slice(0, 4);
  const seatHeight = row + u(6);
  const seatsHeight = Math.ceil(seats.length / 2) * (seatHeight + gap) - gap;
  const bodyHeight = (code.length ? small + gap * 4 + keyHeight : 0) + seatsHeight;
  let top = header + Math.max(0, half(height - footer - header - bodyHeight));
  if (code.length) {
    text('Room code', half(width), top + half(small), small, palette.muted, 'center');
    top += small + gap * 2;
    for (const [index, letter] of code.entries()) {
      const x = half(width - keysWidth) + index * (keyWidth + keyGap);
      shapes.round(x, top, keyWidth, keyHeight, u(14), 'rgba(242,234,214,0.14)');
      shapes.round(x + 1, top + 1, keyWidth - 2, keyHeight - 2, u(13), 'rgba(14,13,20,0.58)');
      text(
        letter,
        x + half(keyWidth),
        top + half(keyHeight),
        code.length > 6 ? title : codeFont,
        palette.ink,
        'center',
      );
    }
    top += keyHeight + gap * 2;
  }
  const col = half(roomWidth - gap);
  for (const [index, seat] of seats.entries()) {
    const x = pad + (index % 2) * (col + gap);
    const y = top + Math.floor(index / 2) * (seatHeight + gap);
    const center = y + half(seatHeight);
    shapes.card(x, y, col, seatHeight, false, unit);
    const left = x + u(14);
    const iconY = center - half(icon);
    if (seat) {
      shapes.round(left, iconY, icon, icon, half(icon), seat.local ? palette.yellow : palette.soft);
      text([...seat.name][0]?.toUpperCase() ?? '?', left + half(icon), center, small, palette.dark, 'center');
      if (seat.ready) drawPlayerIcon(shapes, 'done', x + col - u(32), center - u(12), u(24), palette.green);
      text(seat.name, left + icon + u(12), center, title, palette.ink, 'left', col - icon - u(65));
    } else {
      for (let dot = 0; dot < 3; dot++) shapes.disc(left + u(3 + dot * 8), center, u(2), palette.muted);
      text('Waiting for a player', left + u(32), center, title, palette.muted, 'left', col - u(60));
    }
  }
}

export function drawPlayerMatchBody(p: PlayerMatchPainter, view: Screen) {
  const { width, height, pad, header, footer, row, gap, small, title, u, text } = p;
  if (view.kind === 'waiting') {
    waiting(p, view);
  } else if (view.kind === 'rooms') {
    const actions = view.rows.filter((entry) => entry.icon !== 'room');
    const rooms = view.rows.filter((entry) => entry.icon === 'room');
    const selected = view.rows[view.focus]?.id;
    let y = header;
    groupRows(p, actions, selected, y);
    y += actions.length * row + gap + u(6);
    if (view.mode === 'nearby') drawPlayerIcon(p.shapes, 'wifi', pad + u(6), y, u(18), palette.muted);
    const labelLeft = pad + u(view.mode === 'nearby' ? 32 : 6);
    text(view.label, labelLeft, y + half(small), small, palette.muted, 'left', width - labelLeft - pad);
    y += small + gap;
    const visible = Math.min(
      width >= u(752) ? 3 : 2,
      Math.max(1, Math.floor((height - footer - y - (view.notice ? small + gap : 0)) / row)),
    );
    const focusedRoom = rooms.findIndex(({ id }) => id === selected);
    const offset = Math.max(0, focusedRoom - visible + 1);
    groupRows(p, rooms.slice(offset, offset + visible), selected, y);
  } else {
    text(view.notice, half(width), header + row, title, palette.ink, 'center', width - pad * 2);
    groupRows(p, view.rows, view.rows[view.focus]?.id, header + row + gap * 4);
    return;
  }
  if (view.notice)
    text(view.notice, half(width), height - footer - half(small) - gap, small, palette.ink, 'center', width - pad * 2);
}
