import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';

import opentype from 'opentype.js';
import type { Font } from '@ogm/contracts';

type GlyphRange = Font['glyph_ranges'][number];
type FontCategory = NonNullable<Font['categories']>[number];

function rangeFor(codepoint: number): GlyphRange | undefined {
  if (codepoint >= 0x20 && codepoint <= 0x7e) return 'basic-latin';
  if (codepoint >= 0xa0 && codepoint <= 0xff) return 'latin-1';
  if (codepoint >= 0x100 && codepoint <= 0x17f) return 'latin-ext-a';
  if (codepoint >= 0x180 && codepoint <= 0x24f) return 'latin-ext-b';
  if (codepoint >= 0x370 && codepoint <= 0x3ff) return 'greek';
  if (codepoint >= 0x400 && codepoint <= 0x52f) return 'cyrillic';
  if (codepoint >= 0x4e00 && codepoint <= 0x9fff) return 'cjk';
  if (codepoint >= 0x2000) return 'symbols';
  return undefined;
}

const SAMPLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

type Point = { x: number; y: number };

type Names = Record<string, Record<string, string> | undefined>;

/** getEnglishName misses fonts that only carry Windows names (most Google Fonts builds). */
function englishName(font: opentype.Font, key: string): string | undefined {
  const names = font.names as unknown as { windows?: Names; macintosh?: Names };
  return font.getEnglishName(key) || names.windows?.[key]?.en || names.macintosh?.[key]?.en || undefined;
}

function glyphFor(font: opentype.Font, char: string): opentype.Glyph | undefined {
  const index = font.charToGlyphIndex(char);
  return index > 0 ? font.glyphs.get(index) : undefined;
}

/** The outline as closed polygons, curves sampled, so a scanline can measure it. */
function polygons(glyph: opentype.Glyph): Point[][] {
  const out: Point[][] = [];
  let current: Point[] = [];
  let last: Point = { x: 0, y: 0 };
  for (const command of glyph.path.commands) {
    if (command.type === 'M') {
      if (current.length) out.push(current);
      current = [{ x: command.x, y: command.y }];
    } else if (command.type === 'L') {
      current.push({ x: command.x, y: command.y });
    } else if (command.type === 'Q' || command.type === 'C') {
      for (let step = 1; step <= 8; step += 1) {
        const t = step / 8;
        const u = 1 - t;
        const x =
          command.type === 'Q'
            ? u * u * last.x + 2 * u * t * command.x1 + t * t * command.x
            : u * u * u * last.x + 3 * u * u * t * command.x1 + 3 * u * t * t * command.x2 + t * t * t * command.x;
        const y =
          command.type === 'Q'
            ? u * u * last.y + 2 * u * t * command.y1 + t * t * command.y
            : u * u * u * last.y + 3 * u * u * t * command.y1 + 3 * u * t * t * command.y2 + t * t * t * command.y;
        current.push({ x, y });
      }
    }
    if ('x' in command) last = { x: command.x, y: command.y };
  }
  if (current.length) out.push(current);
  return out;
}

/** Total inked width along a horizontal line, in glyph units. */
function inkWidth(shapes: Point[][], y: number): number {
  const crossings: number[] = [];
  for (const shape of shapes) {
    for (let index = 0; index < shape.length; index += 1) {
      const a = shape[index]!;
      const b = shape[(index + 1) % shape.length]!;
      if (a.y > y !== b.y > y) crossings.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
  }
  crossings.sort((a, b) => a - b);
  let width = 0;
  for (let index = 0; index + 1 < crossings.length; index += 2) width += crossings[index + 1]! - crossings[index]!;
  return width;
}

/** Typeset capitals with flat feet and tops share one baseline and cap height; hand lettering wanders off both. */
function wandersOffBaseline(font: opentype.Font): boolean {
  const boxes = [...'HIELTFN'].flatMap((char) => glyphFor(font, char)?.getBoundingBox() ?? []);
  if (boxes.length < 4) return false;
  const spread = (values: number[]) => (Math.max(...values) - Math.min(...values)) / font.unitsPerEm;
  return spread(boxes.map((box) => box.y1)) >= 0.04 && spread(boxes.map((box) => box.y2)) >= 0.04;
}

/**
 * Reads the I (or l): serif when the ink at both its foot and its top is well wider than the stem, display when both
 * ends taper to a point (pen-cut or flared lettering), else sans.
 */
function stemShape(font: opentype.Font): 'serif' | 'sans' | 'display' | undefined {
  const glyph = glyphFor(font, 'I') ?? glyphFor(font, 'l');
  if (!glyph) return undefined;
  const shapes = polygons(glyph);
  const box = glyph.getBoundingBox();
  const height = box.y2 - box.y1;
  if (!shapes.length || height <= 0) return undefined;
  const at = (fraction: number) => inkWidth(shapes, box.y1 + fraction * height);
  const stem = at(0.5);
  if (stem <= 0) return undefined;
  if (at(0.02) < stem * 0.45 && at(0.98) < stem * 0.45) return 'display';
  const foot = Math.max(at(0.02), at(0.04));
  const top = Math.max(at(0.96), at(0.98));
  return foot >= stem * 1.4 && top >= stem * 1.4 ? 'serif' : 'sans';
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** An edge along an axis or a 45° diagonal: exactly for a line, within 6° for a curve (CRT-style pixel fonts wobble). */
function gridDirection(dx: number, dy: number, curve: boolean): boolean {
  if (dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)) return true;
  if (!curve) return false;
  const angle = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  return [0, 45, 90].some((target) => Math.abs(angle - target) <= 6);
}

/**
 * Pixel fonts draw only near-straight edges along the axes or at 45°. `px` is the em in pixels when the outlines sit
 * exactly on a clean coarse grid, else null.
 */
function pixelGrid(font: opentype.Font): { px: number | null } | undefined {
  let grid = 0;
  let edges = 0;
  let exact = true;
  for (const char of SAMPLE) {
    const glyph = glyphFor(font, char);
    if (!glyph) continue;
    let last: Point | undefined;
    for (const command of glyph.path.commands) {
      if (command.type === 'Z') continue;
      if (last && command.type !== 'M') {
        if (!gridDirection(command.x - last.x, command.y - last.y, command.type !== 'L')) return undefined;
        if (command.type === 'Q' || command.type === 'C') {
          // A curve passes only if it barely bows off its chord.
          const chord = Math.hypot(command.x - last.x, command.y - last.y) || 1;
          const controls =
            command.type === 'Q'
              ? [[command.x1, command.y1]]
              : [
                  [command.x1, command.y1],
                  [command.x2, command.y2],
                ];
          const bow = Math.max(
            ...controls.map(
              ([x, y]) =>
                Math.abs((command.x - last!.x) * (y! - last!.y) - (command.y - last!.y) * (x! - last!.x)) / chord,
            ),
          );
          if (bow > font.unitsPerEm * 0.02) return undefined;
          exact = false;
        }
        const dx = Math.abs(command.x - last.x);
        const dy = Math.abs(command.y - last.y);
        if (dx !== 0 && dy !== 0 && dx !== dy) exact = false;
        edges += 1;
      }
      for (const value of [command.x, command.y]) grid = gcd(grid, Math.abs(Math.round(value)));
      last = { x: command.x, y: command.y };
    }
  }
  if (!edges) return undefined;
  const px = exact && grid ? Math.round(font.unitsPerEm / grid) : 0;
  return { px: px > 0 && px <= 64 ? px : null };
}

/** Same contours, and line and curve step counts within 20%: how a small cap resembles its capital. */
function sameDrawing(upper: opentype.Glyph, lower: opentype.Glyph): boolean {
  const count = (glyph: opentype.Glyph, types: string) =>
    glyph.path.commands.filter((command) => types.includes(command.type)).length;
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.2;
  return (
    count(upper, 'M') === count(lower, 'M') &&
    close(count(upper, 'L'), count(lower, 'L')) &&
    close(count(upper, 'QC'), count(lower, 'QC'))
  );
}

/** A titling face has no lowercase of its own: the lowercase is missing, repeats the capitals or draws small caps. */
function titling(font: opentype.Font): boolean {
  const pairs = ['Aa', 'Ee', 'Gg', 'Rr'].flatMap(([upper, lower]) => {
    const capital = glyphFor(font, upper!);
    return capital ? [[capital, glyphFor(font, lower!)] as const] : [];
  });
  const matching = pairs.filter(([capital, small]) => !small || sameDrawing(capital, small)).length;
  return pairs.length > 0 && matching >= Math.ceil(pairs.length * 0.75);
}

const NAME_HINTS: Array<[FontCategory, RegExp]> = [
  ['pixel', /pixel|8.?bit|16.?bit|bitmap/],
  ['handwritten', /hand|script|brush|marker|chalk|crayon|scribble|scrawl|cursive|comic/],
  ['blackletter', /fraktur|gotisch|blackletter|textura|schwabacher|old english/],
  ['monospace', /\bmono\b|mono$|monospace|typewriter|\bcode\b/],
  ['condensed', /narrow|condensed|compressed/],
  ['display', /display|poster|headline|title|deco/],
];

function categoriesFor(font: opentype.Font, monospace: boolean, pixel: boolean): FontCategory[] {
  const os2 = font.tables.os2 as { sFamilyClass?: number; panose?: number[]; usWidthClass?: number } | undefined;
  const ibmClass = (os2?.sFamilyClass ?? 0) >> 8;
  const panose = os2?.panose ?? [];
  const names = `${englishName(font, 'fontFamily') ?? ''} ${englishName(font, 'fullName') ?? ''}`.toLowerCase();
  const found = new Set<FontCategory>();
  for (const [category, hint] of NAME_HINTS) if (hint.test(names)) found.add(category);
  if (pixel) found.add('pixel');
  if (monospace || (font.tables.post as { isFixedPitch?: number } | undefined)?.isFixedPitch) found.add('monospace');
  if (panose[0] === 3 || ibmClass === 10 || (!pixel && wandersOffBaseline(font))) found.add('handwritten');
  if (panose[0] === 4 || ibmClass === 9) found.add('display');
  if ((os2?.usWidthClass ?? 5) <= 3) found.add('condensed');
  if (titling(font)) found.add('display');
  if (!found.has('pixel') && !found.has('handwritten') && !found.has('blackletter')) {
    let shape: FontCategory | undefined;
    if (ibmClass >= 1 && ibmClass <= 7) shape = 'serif';
    else if (ibmClass === 8) shape = 'sans';
    else if (panose[0] === 2 && panose[1]! >= 2 && panose[1]! <= 10) shape = 'serif';
    else if (panose[0] === 2 && panose[1]! >= 11) shape = 'sans';
    else shape = stemShape(font);
    if (shape) found.add(shape);
  }
  return [...found];
}

function isItalic(font: opentype.Font): boolean {
  const os2 = font.tables.os2 as { fsSelection?: number } | undefined;
  const head = font.tables.head as { macStyle?: number } | undefined;
  const post = font.tables.post as { italicAngle?: number } | undefined;
  return (
    Boolean((os2?.fsSelection ?? 0) & 1) ||
    Boolean((head?.macStyle ?? 0) & 2) ||
    (post?.italicAngle ?? 0) !== 0 ||
    /italic|oblique/i.test(englishName(font, 'fontSubfamily') ?? '')
  );
}

export async function measureFont(file: string): Promise<Font> {
  const bytes = await readFile(file);
  const array = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const font = opentype.parse(array);
  const widths = new Set<number>();
  const ranges = new Set<GlyphRange>();
  for (let index = 0; index < font.glyphs.length; index += 1) {
    const glyph = font.glyphs.get(index);
    if (glyph.advanceWidth) widths.add(glyph.advanceWidth);
    for (const codepoint of glyph.unicodes ?? []) {
      const range = rangeFor(codepoint);
      if (range) ranges.add(range);
    }
  }
  const extension = extname(file).slice(1).toLowerCase();
  const format = ['ttf', 'otf', 'woff', 'woff2'].includes(extension) ? (extension as Font['formats'][number]) : 'ttf';
  const monospace = widths.size <= 1;
  const pixel = pixelGrid(font);
  const axes = (font.tables.fvar as { axes?: Array<{ tag: string; minValue: number; maxValue: number }> } | undefined)
    ?.axes;
  const wght = axes?.find((axis) => axis.tag === 'wght');
  return {
    // A nameless font is its own family: a shared placeholder would merge unrelated faces into one family's toggles.
    family: englishName(font, 'preferredFamily') || englishName(font, 'fontFamily') || basename(file, extname(file)),
    style: englishName(font, 'preferredSubfamily') || englishName(font, 'fontSubfamily') || 'Regular',
    ...(font.tables.os2?.usWeightClass ? { weight: font.tables.os2.usWeightClass } : {}),
    ...(wght ? { weight_range: [Math.round(wght.minValue), Math.round(wght.maxValue)] } : {}),
    italic: isItalic(font),
    categories: categoriesFor(font, monospace, pixel !== undefined),
    glyph_ranges: [...ranges],
    glyph_count: font.glyphs.length,
    monospace,
    pixel_font_px: pixel?.px ?? null,
    formats: [format],
  };
}
