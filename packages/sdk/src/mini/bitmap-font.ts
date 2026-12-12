type BitmapGlyph = readonly [
  x: number,
  y: number,
  w: number,
  h: number,
  xOffset: number,
  yOffset: number,
  advance: number,
];

export interface BitmapFontDefinition {
  readonly family: string;
  readonly size: number;
  readonly lineHeight: number;
  readonly ascent: number;
  readonly atlas: string;
  readonly glyphs: Readonly<Record<string, BitmapGlyph>>;
}

interface BitmapFont {
  family: string;
  size: number;
  lineHeight: number;
  ascent: number;
  atlas: CanvasImageSource;
  width: number;
  height: number;
  glyphs: Map<string, BitmapGlyph>;
}

interface TextState {
  selection?: { font: BitmapFont; scale: number };
  align: 'start' | 'left' | 'center' | 'right';
  baseline: 'top' | 'middle' | 'alphabetic';
}

function invalid(api: string, reason: string): never {
  throw new TypeError(`mini subset: ${api} ${reason}`);
}

function registerFont(definition: BitmapFontDefinition, atlas: CanvasImageSource): BitmapFont {
  if (
    !definition ||
    typeof definition.family !== 'string' ||
    !/^[\w-]+$/u.test(definition.family) ||
    ![definition.size, definition.lineHeight, definition.ascent].every(Number.isSafeInteger) ||
    definition.size <= 0 ||
    definition.lineHeight <= 0 ||
    definition.ascent < 0 ||
    definition.ascent > definition.lineHeight ||
    typeof definition.atlas !== 'string' ||
    definition.atlas.length === 0 ||
    !definition.glyphs ||
    typeof definition.glyphs !== 'object' ||
    Array.isArray(definition.glyphs)
  ) {
    invalid('registerBitmapFont()', 'needs valid bitmap font metadata');
  }
  if (!atlas || typeof atlas !== 'object' || !('width' in atlas) || !('height' in atlas)) {
    invalid('registerBitmapFont()', 'needs a bitmap atlas');
  }
  const width = 'naturalWidth' in atlas ? atlas.naturalWidth : atlas.width;
  const height = 'naturalHeight' in atlas ? atlas.naturalHeight : atlas.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    invalid('registerBitmapFont()', 'needs a bitmap atlas with positive integer dimensions');
  }

  const glyphs = new Map<string, BitmapGlyph>();
  for (const [character, glyph] of Object.entries(definition.glyphs)) {
    if (
      [...character].length !== 1 ||
      !Array.isArray(glyph) ||
      glyph.length !== 7 ||
      ![...glyph].every(Number.isSafeInteger)
    ) {
      invalid('registerBitmapFont()', `has invalid metrics for ${JSON.stringify(character)}`);
    }
    const [x, y, w, h, xOffset, yOffset, advance] = glyph;
    if (Math.min(x, y, w, h, advance) < 0 || x + w > width || y + h > height) {
      invalid('registerBitmapFont()', `has out-of-bounds metrics for ${JSON.stringify(character)}`);
    }
    glyphs.set(character, [x, y, w, h, xOffset, yOffset, advance]);
  }
  return {
    family: definition.family,
    size: definition.size,
    lineHeight: definition.lineHeight,
    ascent: definition.ascent,
    atlas,
    width,
    height,
    glyphs,
  };
}

export function createBitmapText(
  raw: CanvasRenderingContext2D,
  makeCanvas: () => HTMLCanvasElement,
  getContext: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null = (canvas) => canvas.getContext('2d'),
) {
  const fonts = new Map<string, BitmapFont>();
  let defaultSelection: TextState['selection'];
  let state: TextState = { align: 'start', baseline: 'alphabetic' };
  const stack: TextState[] = [];
  let tint:
    { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; font?: BitmapFont; color?: string } | undefined;

  function atlasFor(font: BitmapFont): HTMLCanvasElement {
    if (!tint) {
      const canvas = makeCanvas();
      const context = getContext(canvas);
      if (!context) throw new Error('mini subset: could not create bitmap font canvas');
      tint = { canvas, context };
    }
    const color = raw.fillStyle;
    if (typeof color !== 'string') invalid('fillText()', 'needs a solid fillStyle');
    const { canvas, context } = tint;
    if (tint.font === font && tint.color === color) return canvas;

    tint.font = undefined;
    if (canvas.width !== font.width) canvas.width = font.width;
    if (canvas.height !== font.height) canvas.height = font.height;
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, font.width, font.height);
    context.drawImage(font.atlas, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.fillStyle = color;
    context.fillRect(0, 0, font.width, font.height);
    tint.font = font;
    tint.color = color;
    return canvas;
  }

  return {
    register(definition: BitmapFontDefinition, atlas: CanvasImageSource): void {
      const font = registerFont(definition, atlas);
      if (fonts.has(font.family)) invalid('registerBitmapFont()', `already registered ${font.family}`);
      fonts.set(font.family, font);
      defaultSelection ??= { font, scale: 1 };
    },
    get font(): string {
      const selection = state.selection ?? defaultSelection;
      return selection ? `${selection.font.size * selection.scale}px ${selection.font.family}` : '';
    },
    set font(value: string) {
      const match = typeof value === 'string' && /^([1-9]\d*)px ([\w-]+)$/u.exec(value);
      const font = match && fonts.get(match[2]);
      const size = match ? Number(match[1]) : 0;
      if (!font || !Number.isSafeInteger(size) || size % font.size !== 0) {
        invalid('font', 'needs an integer size multiple of a registered bitmap font');
      }
      state.selection = { font, scale: size / font.size };
    },
    get textAlign(): TextState['align'] {
      return state.align;
    },
    set textAlign(value: CanvasTextAlign) {
      if (value !== 'start' && value !== 'left' && value !== 'center' && value !== 'right') {
        invalid('textAlign', 'needs start, left, center or right');
      }
      state.align = value;
    },
    get textBaseline(): TextState['baseline'] {
      return state.baseline;
    },
    set textBaseline(value: CanvasTextBaseline) {
      if (value !== 'top' && value !== 'middle' && value !== 'alphabetic') {
        invalid('textBaseline', 'needs top, middle or alphabetic');
      }
      state.baseline = value;
    },
    save(): void {
      stack.push({ ...state });
    },
    restore(): void {
      state = stack.pop() ?? state;
    },
    fillText(text: string, x: number, y: number): void {
      if (arguments.length !== 3 || typeof text !== 'string' || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
        invalid('fillText()', 'needs text and integer x and y coordinates');
      }
      const selection = state.selection ?? defaultSelection;
      if (!selection) invalid('fillText()', 'needs a registered bitmap font');
      const { font, scale } = selection;
      if ('width' in font.atlas && font.atlas.width === 0) invalid('fillText()', 'needs an open bitmap atlas');
      const fallback = font.glyphs.get('?');
      const glyphs = [...text].map((character) => font.glyphs.get(character) ?? fallback);
      const fallbackAdvance = Math.floor(font.size / 2);
      const width = glyphs.reduce((sum, glyph) => sum + (glyph?.[6] ?? fallbackAdvance) * scale, 0);
      let pen = state.align === 'center' ? x - Math.floor(width / 2) : state.align === 'right' ? x - width : x;
      const baseline =
        state.baseline === 'alphabetic'
          ? font.ascent * scale
          : state.baseline === 'middle'
            ? Math.floor((font.lineHeight * scale) / 2)
            : 0;
      let atlas: HTMLCanvasElement | undefined;
      for (const glyph of glyphs) {
        if (glyph) {
          const [sx, sy, w, h, xOffset, yOffset, advance] = glyph;
          if (w > 0 && h > 0) {
            raw.drawImage(
              (atlas ??= atlasFor(font)),
              sx,
              sy,
              w,
              h,
              pen + xOffset * scale,
              y - baseline + yOffset * scale,
              w * scale,
              h * scale,
            );
          }
          pen += advance * scale;
        } else {
          pen += fallbackAdvance * scale;
        }
      }
    },
  };
}
