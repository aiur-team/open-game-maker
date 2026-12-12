import type { BitmapFontDefinition, MiniCanvas, MiniRealm } from '../../../sdk/src/mini/shim.js';
import { gmMark640, gmMark752 } from './brand-data.js';
import { drawPlayerMatchBody, drawPlayerMatchChoices, type PlayerMatchPainter } from './match-render.js';
import type { PlayerMatchView } from './match.js';
import { backdrop640, backdrop752, fontAtlas, fontMetrics } from './render-data.js';
import { drawFaceBadge, drawPlayerIcon, palette, playerShapes } from './render-style.js';

export interface PlayerRow {
  label: string;
  detail?: string;
  icon?: ImageBitmap;
  kind?: 'game' | 'update' | 'settings' | 'sync';
  badge?: string;
  count?: number;
  progress?: number;
  segments?: { labels: readonly string[]; selected: number };
  volume?: number;
  toggle?: boolean;
  chevron?: boolean;
  split?: boolean;
}

export interface PlayerView {
  title: string;
  library?: boolean;
  account: string | null;
  wifi: boolean;
  battery: number | null;
  rows: readonly PlayerRow[];
  focus: number;
  confirm: 'east' | 'south';
  confirmHint: string;
  backHint: string;
  toast?: string;
  nameGrid?: { value: string; cursor: number };
  match?: PlayerMatchView;
}

const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const nameKeys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function pngBytes(text: string): ArrayBuffer {
  const bytes = new Uint8Array((text.length / 4) * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0));
  for (let input = 0, output = 0; input < text.length; input += 4) {
    const bits =
      (base64Alphabet.indexOf(text[input]!) << 18) |
      (base64Alphabet.indexOf(text[input + 1]!) << 12) |
      (Math.max(0, base64Alphabet.indexOf(text[input + 2]!)) << 6) |
      Math.max(0, base64Alphabet.indexOf(text[input + 3]!));
    bytes[output++] = bits >> 16;
    bytes[output++] = bits >> 8;
    bytes[output++] = bits;
  }
  return bytes.buffer;
}

function layoutFor(canvas: MiniCanvas) {
  const unit = canvas.width <= 376 ? 2 : 1;
  const wide = canvas.width * unit >= 752;
  const u = (px: number) => Math.round(px / unit);
  return {
    unit,
    wide,
    u,
    pad: u(wide ? 18 : 14),
    header: u(wide ? 60 : 52),
    footer: u(wide ? 50 : 44),
    row: u(wide ? 66 : 56),
    gameRow: u(wide ? 76 : 64),
    gameLogoWidth: u(wide ? 210 : 170),
    gap: u(wide ? 8 : 6),
    icon: u(wide ? 44 : 36),
    title: u(wide ? 24 : 20),
    small: u(16),
  };
}

function loadFonts(register: MiniRealm['registerBitmapFont'], atlas: ImageBitmap, sizes: readonly number[]) {
  const fonts = new Map<number, BitmapFontDefinition>();
  for (const [size, lineHeight, ascent, metrics] of fontMetrics) {
    if (!sizes.includes(size)) continue;
    const glyphs: Record<string, BitmapFontDefinition['glyphs'][string]> = {};
    for (const token of metrics.split(' ')) {
      const [code, x, y, w, h, offsetX, offsetY, advance] = token.split(',').map((n) => parseInt(n, 16));
      glyphs[String.fromCodePoint(code!)] = [x!, y!, w!, h!, offsetX!, offsetY!, advance!];
    }
    const font = { family: `player-${size}`, size, lineHeight, ascent, atlas: 'fredoka.png', glyphs };
    fonts.set(size, font);
    register(font, atlas);
  }
  return fonts;
}

function rowGroups(rows: readonly PlayerRow[]) {
  const groups: { row: PlayerRow; index: number }[][] = [];
  for (const [index, row] of rows.entries()) {
    const previous = groups.at(-1);
    if (row.split && previous?.length === 1 && previous[0]?.row.split) {
      previous.push({ row, index });
    } else {
      groups.push([{ row, index }]);
    }
  }
  return groups;
}

export function createPlayerRenderer(
  canvas: MiniCanvas,
  registerBitmapFont: MiniRealm['registerBitmapFont'],
  decode: (png: ArrayBuffer) => ImageBitmap,
): (view: PlayerView) => void {
  const ctx = canvas.getContext('2d');
  const shapes = playerShapes(ctx);
  const { fill, round, card, libraryCard, focusLibraryRow } = shapes;
  const { width, height } = canvas;
  const { unit, wide, u, pad, header, footer, row, gameRow, gameLogoWidth, gap, icon, title, small } =
    layoutFor(canvas);
  const backdrop = decode(pngBytes(wide ? backdrop752 : backdrop640));
  const brand = decode(pngBytes(wide ? gmMark752 : gmMark640));
  const codeFont = unit === 2 ? u(40) : title;
  const fonts = loadFonts(registerBitmapFont, decode(pngBytes(fontAtlas)), [small, title, codeFont]);
  const contentWidth = width - pad * 2;
  const middle = (size: number) => Math.floor(size / 2);
  const matchPainter: PlayerMatchPainter = {
    shapes,
    width,
    height,
    unit,
    u,
    pad,
    header,
    footer,
    row,
    gap,
    icon,
    small,
    title,
    codeFont,
    text,
    textWidth,
  };

  function textWidth(value: string, size: number) {
    const glyphs = fonts.get(size)!.glyphs;
    let pixels = 0;
    for (const char of value) pixels += (glyphs[char] ?? glyphs['?'])![6];
    return pixels;
  }

  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string = palette.ink,
    align: MiniCanvasTextAlign = 'left',
    limit = Infinity,
  ) {
    if (!value || limit < size) return;
    let display = value;
    if (textWidth(value, size) > limit) {
      const glyphs = [...value];
      do {
        glyphs.pop();
        display = glyphs.join('') + '…';
      } while (glyphs.length && textWidth(display, size) > limit);
    }
    ctx.font = `${size}px player-${size}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(display, x, y);
  }

  function drawHeader(view: PlayerView) {
    const center = middle(header);
    const statLeft = width - pad - u(view.battery === null ? 23 : 103);
    if (view.library) {
      const scale = unit === 1 ? 2 : 1;
      const markWidth = brand.width * scale;
      const markHeight = brand.height * scale;
      ctx.drawImage(brand, pad, center - middle(markHeight), markWidth, markHeight);
      const start = pad + markWidth + u(12);
      const avatar = header - u(26);
      if (view.account) {
        round(start, center - middle(avatar), avatar, avatar, middle(avatar), palette.yellow);
        text([...view.account][0]!.toUpperCase(), start + middle(avatar), center, small, palette.dark, 'center');
      }
      const labelStart = view.account ? start + avatar + u(8) : start;
      text(view.account || 'Not paired', labelStart, center, small, palette.ink, 'left', statLeft - labelStart - gap);
    } else {
      text(view.title, pad, center, title, palette.ink, 'left', statLeft - pad - gap);
    }
    const statusSize = u(22);
    const iconY = center - middle(statusSize);
    drawPlayerIcon(shapes, 'wifi', statLeft, iconY, statusSize, view.wifi ? palette.ink : palette.muted);
    if (!view.wifi) drawPlayerIcon(shapes, 'off', statLeft, iconY, statusSize, palette.muted);
    if (view.battery === null) return;
    const batteryX = statLeft + u(36);
    round(batteryX, center - u(8), u(25), u(16), u(4), palette.ink);
    round(batteryX + u(2), center - u(6), u(21), u(12), u(2), palette.night);
    fill(batteryX + u(4), center - u(4), Math.round((u(17) * view.battery) / 100), u(8), palette.ink);
    fill(batteryX + u(26), center - u(3), u(2), u(6), palette.ink);
    text(`${view.battery}%`, width - pad, center, small, palette.ink, 'right');
  }

  function logo(bitmap: ImageBitmap, x: number, y: number) {
    if (bitmap.width <= icon && bitmap.height <= icon) {
      ctx.drawImage(bitmap, x + middle(icon - bitmap.width), y + middle(icon - bitmap.height));
      return true;
    }
    return false;
  }

  function drawGameLogo(bitmap: ImageBitmap, x: number, y: number, boxWidth: number, boxHeight: number) {
    // Mini Canvas only permits integer upscaling. The file loader already downsamples large pack icons.
    const scale = Math.min(Math.floor(boxWidth / bitmap.width), Math.floor(boxHeight / bitmap.height));
    if (scale < 1) return false;
    const fittedWidth = bitmap.width * scale;
    const fittedHeight = bitmap.height * scale;
    ctx.drawImage(
      bitmap,
      x + middle(boxWidth - fittedWidth),
      y + middle(boxHeight - fittedHeight),
      fittedWidth,
      fittedHeight,
    );
    return true;
  }

  function drawRow(
    entry: PlayerRow,
    x: number,
    y: number,
    w: number,
    focused: boolean,
    {
      grouped = false,
      height: rowHeight = row,
      choices,
    }: { grouped?: boolean; height?: number; choices?: Extract<PlayerMatchView, { kind: 'choices' }> } = {},
  ) {
    if (!grouped) card(x, y, w, rowHeight, focused, unit);
    else if (focused) focusLibraryRow(x, y, w, rowHeight, unit);
    const center = y + middle(rowHeight);
    let left = x + u(10);
    let right = x + w - u(16);
    const hasGameLogo =
      grouped &&
      entry.kind === 'game' &&
      entry.icon !== undefined &&
      drawGameLogo(entry.icon, left, y + u(4), gameLogoWidth, rowHeight - u(8));
    if (choices) {
      if (!hasGameLogo)
        text(entry.label, left + middle(gameLogoWidth), center, title, palette.ink, 'center', gameLogoWidth);
      const start = left + gameLogoWidth + u(14);
      drawPlayerMatchChoices(matchPainter, choices, start, y, x + w - u(12) - start, rowHeight);
      return;
    }
    if (hasGameLogo) {
      left += gameLogoWidth + u(14);
    } else if (entry.kind) {
      const iconY = center - middle(icon);
      if (!entry.icon || !logo(entry.icon, left, iconY)) {
        const active = entry.kind === 'update';
        round(left, iconY, icon, icon, u(12), active ? palette.green : 'rgba(242,234,214,0.10)');
        const glyph = u(22);
        drawPlayerIcon(
          shapes,
          entry.kind,
          left + middle(icon - glyph),
          center - middle(glyph),
          glyph,
          active ? palette.dark : palette.ink,
        );
      }
      left += icon + u(14);
    }

    if (entry.chevron || entry.label.startsWith('Paired to ')) {
      const glyph = u(20);
      right -= glyph;
      drawPlayerIcon(
        shapes,
        entry.chevron ? 'chevron' : 'paired',
        right,
        center - middle(glyph),
        glyph,
        entry.chevron ? palette.muted : palette.green,
      );
      right -= u(8);
    }
    if (entry.segments) {
      const trackHeight = row - u(16);
      const segments = entry.segments;
      const items = segments.labels.map((label) => textWidth(label, small) + u(28));
      const spacing = u(4);
      const total = items.reduce((sum, size) => sum + size + spacing, spacing);
      let edge = right - total;
      round(edge, center - middle(trackHeight), total, trackHeight, middle(trackHeight), 'rgba(15,14,22,0.56)');
      edge += spacing;
      for (const [index, label] of segments.labels.entries()) {
        const size = items[index]!;
        const active = index === segments.selected;
        if (active) {
          round(
            edge,
            center - middle(trackHeight) + spacing,
            size,
            trackHeight - spacing * 2,
            middle(trackHeight),
            palette.ink,
          );
        }
        text(label, edge + middle(size), center, small, active ? palette.dark : palette.muted, 'center');
        edge += size + spacing;
      }
      right -= total + gap;
    }
    if (entry.volume !== undefined) {
      const trackWidth = u(wide ? 180 : 130);
      const trackHeight = u(10);
      const trackX = right - trackWidth;
      const trackY = center - middle(trackHeight);
      round(trackX, trackY, trackWidth, trackHeight, u(5), 'rgba(15,14,22,0.60)');
      round(trackX, trackY, Math.round(trackWidth * entry.volume), trackHeight, u(5), palette.green);
      right = trackX - gap;
    }
    if (entry.toggle !== undefined) {
      const switchWidth = u(56);
      const switchHeight = u(32);
      const switchX = right - switchWidth;
      round(
        switchX,
        center - middle(switchHeight),
        switchWidth,
        switchHeight,
        u(16),
        entry.toggle ? palette.green : palette.soft,
      );
      const thumb = u(24);
      const thumbX = entry.toggle ? right - thumb - u(4) : switchX + u(4);
      round(thumbX, center - middle(thumb), thumb, thumb, middle(thumb), palette.ink);
      right = switchX - gap;
    }
    if (entry.count !== undefined) {
      const value = String(entry.count);
      const size = Math.max(textWidth(value, small) + u(14), u(28));
      round(right - size, center - u(14), size, u(28), u(14), palette.green);
      text(value, right - middle(size), center, small, palette.dark, 'center');
      right -= size + gap;
    }
    if (entry.detail) {
      const limit = Math.floor((right - left) / 2);
      text(entry.detail, right, center, small, palette.muted, 'right', limit);
      right -= Math.min(limit, textWidth(entry.detail, small)) + u(10);
    }
    if (entry.badge) {
      const positive = entry.badge === 'Update ready';
      const size = textWidth(entry.badge, small) + u(22);
      right -= size;
      round(right, center - u(13), size, u(26), u(13), positive ? palette.green : palette.soft);
      text(entry.badge, right + middle(size), center, small, positive ? palette.dark : palette.ink, 'center');
      right -= u(12);
    }
    if (!hasGameLogo) text(entry.label, left, center, title, palette.ink, 'left', right - left);
    if (entry.progress !== undefined) {
      const span = x + w - u(16) - left;
      const top = y + rowHeight - u(7);
      fill(left, top, span, u(2), palette.soft);
      fill(left, top, Math.round(span * entry.progress), u(2), palette.green);
    }
  }

  function drawLibrary(view: PlayerView) {
    let position = 0;
    const groups = rowGroups(view.rows).map((entries) => {
      const split = entries[0]!.row.split === true;
      const height = entries[0]!.row.kind === 'game' ? gameRow : row;
      if (split && position > 0) position += gap;
      const top = position;
      position += height;
      return { entries, split, height, top, focused: entries.some(({ index }) => index === view.focus) };
    });
    const available = height - header - footer;
    const focused = groups.find((group) => group.focused);
    let first = 0;
    while (focused && groups[first]!.top < focused.top && focused.top + focused.height - groups[first]!.top > available)
      first += 1;
    const top = groups[first]?.top ?? 0;
    const visible = groups.slice(first).filter((group) => group.top + group.height <= top + available);
    const games = visible.filter((group) => !group.split);
    const firstGame = games[0];
    const lastGame = games.at(-1);
    if (firstGame && lastGame) {
      libraryCard(
        pad,
        header + firstGame.top - top,
        contentWidth,
        lastGame.top + lastGame.height - firstGame.top,
        unit,
      );
    }

    for (const [index, group] of visible.entries()) {
      const y = header + group.top - top;
      const previous = visible[index - 1];
      const columns = group.entries.length;
      const firstWidth = columns === 1 ? contentWidth : middle(contentWidth);
      if (group.split) {
        libraryCard(pad, y, contentWidth, group.height, unit);
        if (columns === 2) fill(pad + firstWidth, y + 1, 1, group.height - 2, palette.rowDivider);
      } else if (previous && !previous.focused && !group.focused) {
        fill(pad + 1, y, contentWidth - 2, 1, palette.rowDivider);
      }
      for (const [column, { row: entry, index: item }] of group.entries.entries()) {
        const x = column === 0 ? pad : pad + firstWidth;
        drawRow(entry, x, y, column === 0 ? firstWidth : width - pad - x, item === view.focus, {
          grouped: true,
          height: group.height,
          choices:
            item === view.focus && entry.kind === 'game' && view.match?.kind === 'choices' ? view.match : undefined,
        });
      }
    }
  }

  function drawNameGrid(grid: NonNullable<PlayerView['nameGrid']>) {
    const values = [...grid.value];
    const slots = Math.min(12, Math.max(3, values.length + 1));
    const slotGap = u(8);
    const slotWidth = Math.min(u(wide ? 58 : 50), Math.floor((contentWidth - (slots - 1) * slotGap) / slots));
    const slotHeight = u(wide ? 66 : 58);
    const keyHeight = row - u(12);
    const keyGap = u(6);
    const totalHeight = slotHeight + gap * 2 + keyHeight * 4 + keyGap * 3;
    const keysY = header + middle(height - header - footer - totalHeight) + slotHeight + gap * 2;
    let slotX = middle(width - (slotWidth * slots + slotGap * (slots - 1)));
    const slotY = keysY - gap * 2 - slotHeight;
    for (let index = 0; index < slots; index += 1) {
      round(slotX, slotY, slotWidth, slotHeight, u(14), 'rgba(242,234,214,0.12)');
      text(values[index] ?? '', slotX + middle(slotWidth), slotY + middle(slotHeight), title, palette.ink, 'center');
      if (index === values.length)
        fill(slotX + u(6), slotY + slotHeight - u(5), slotWidth - u(12), u(3), palette.green);
      slotX += slotWidth + slotGap;
    }
    const columnSpan = (contentWidth + keyGap) / 10;
    for (let index = 0; index < 39; index += 1) {
      const col = index % 10;
      const span = index === 38 ? 2 : 1;
      const x = pad + Math.round(columnSpan * col);
      const keyWidth = pad + Math.round(columnSpan * (col + span)) - keyGap - x;
      const y = keysY + Math.floor(index / 10) * (keyHeight + keyGap);
      if (index === grid.cursor) round(x - u(3), y - u(3), keyWidth + u(6), keyHeight + u(6), u(14), palette.focus);
      const foreground = index === 38 ? palette.dark : palette.ink;
      round(x, y, keyWidth, keyHeight, u(12), index === 38 ? palette.green : palette.soft);
      if (index >= 37) {
        const glyph = u(22);
        drawPlayerIcon(
          shapes,
          index === 37 ? 'delete' : 'done',
          x + middle(keyWidth - glyph),
          y + middle(keyHeight - glyph),
          glyph,
          foreground,
        );
      } else {
        text(
          nameKeys[index] ?? 'Space',
          x + middle(keyWidth),
          y + middle(keyHeight),
          index === 36 ? small : title,
          foreground,
          'center',
        );
      }
    }
  }

  function drawFooter(view: PlayerView) {
    const center = height - middle(footer);
    const badgeSize = u(26);
    const hintGap = u(8);
    for (let offset = 0; offset < footer; offset += 1) {
      const opacity = ((0.92 * offset) / footer).toFixed(3);
      fill(0, height - footer + offset, width, 1, `rgba(15,14,22,${opacity})`);
    }
    let right = width - pad;
    for (const [label, position, enabled] of [
      [view.backHint, view.confirm === 'east' ? 'south' : 'east', true],
      [view.confirmHint, view.confirm, view.match?.kind !== 'waiting' || Boolean(view.match.confirm)],
    ] as const) {
      if (!label) continue;
      const color = enabled ? palette.ink : palette.muted;
      text(label, right, center, small, color, 'right');
      right -= textWidth(label, small) + hintGap + badgeSize;
      if (label === 'Change') {
        drawPlayerIcon(shapes, 'dpad', right, center - middle(badgeSize), badgeSize, palette.ink);
      } else {
        drawFaceBadge(shapes, right, center - middle(badgeSize), badgeSize, position, color);
      }
      right -= u(22);
    }
    const matchNotice = view.match?.kind === 'choices' ? view.match.notice : undefined;
    if (matchNotice) {
      text(matchNotice, pad, center, small, palette.muted, 'left', right - pad);
    } else if (view.toast) {
      drawPlayerIcon(shapes, 'done', pad, center - u(10), u(20), palette.green);
      text(view.toast, pad + u(28), center, small, palette.ink, 'left', right - pad - u(28));
    }
  }

  return (view) => {
    const scale = unit === 1 ? 2 : 1;
    const w = backdrop.width * scale;
    const h = backdrop.height * scale;
    if (w !== width || h !== height) fill(0, 0, width, height, palette.night);
    ctx.drawImage(backdrop, middle(width - w), middle(height - h), w, h);
    drawHeader(view);
    if (view.nameGrid) {
      drawNameGrid(view.nameGrid);
    } else if (view.match && view.match.kind !== 'choices') {
      drawPlayerMatchBody(matchPainter, view.match);
    } else if (view.library) {
      drawLibrary(view);
    } else {
      const groups = rowGroups(view.rows);
      const visible = Math.max(1, Math.floor((height - header - footer + gap) / (row + gap)));
      const current = groups.findIndex((group) => group.some(({ index }) => index === view.focus));
      const scroll = Math.max(0, current - visible + 1);
      for (const [index, group] of groups.slice(scroll, scroll + visible).entries()) {
        const y = header + index * (row + gap);
        const firstWidth = group.length === 1 ? contentWidth : middle(contentWidth - gap);
        for (const [column, { row: entry, index: item }] of group.entries()) {
          const x = column === 0 ? pad : pad + firstWidth + gap;
          drawRow(entry, x, y, column === 0 ? firstWidth : width - pad - x, item === view.focus);
        }
      }
    }
    drawFooter(view);
  };
}

type MiniCanvasTextAlign = ReturnType<MiniCanvas['getContext']>['textAlign'];
