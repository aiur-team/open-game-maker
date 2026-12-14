import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import opentype from 'opentype.js';
import { afterEach, describe, expect, it } from 'vitest';

import { measureFont } from '../src/index.js';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('measureFont', () => {
  it('reports names, glyph coverage, count, and proportional spacing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asset-measure-font-'));
    temporary.push(dir);
    const file = join(dir, 'fixture.ttf');
    const glyphs = [
      new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() }),
      ...Array.from(
        { length: 128 },
        (_, index) =>
          new opentype.Glyph({
            name: `g${index + 32}`,
            unicode: index + 32,
            advanceWidth: 400 + (index % 3) * 50,
            path: new opentype.Path(),
          }),
      ),
    ];
    const font = new opentype.Font({
      familyName: 'Fixture Sans',
      styleName: 'Regular',
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      glyphs,
    });
    await writeFile(file, Buffer.from(font.toArrayBuffer()));

    const measured = await measureFont(file);
    expect(measured).toMatchObject({
      family: 'Fixture Sans',
      style: 'Regular',
      glyph_count: 129,
      monospace: false,
      formats: ['ttf'],
    });
    expect(measured.glyph_ranges).toContain('basic-latin');
  });
});

type Shape = Array<[number, number]>;

function glyph(char: string, shapes: Shape[], curve = false): opentype.Glyph {
  const path = new opentype.Path();
  for (const shape of shapes) {
    const [first, ...rest] = shape;
    path.moveTo(first![0], first![1]);
    for (const [x, y] of rest) path.lineTo(x, y);
    path.close();
  }
  if (curve) {
    path.moveTo(100, 0);
    path.quadraticCurveTo(300, 350, 100, 700);
    path.close();
  }
  return new opentype.Glyph({ name: char, unicode: char.charCodeAt(0), advanceWidth: 600, path });
}

const rect = (x1: number, y1: number, x2: number, y2: number): Shape => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
];

// An I with feet: stem 100 wide, bars 300 wide at the foot and the top.
const serifI: Shape = [
  [100, 0],
  [400, 0],
  [400, 40],
  [300, 40],
  [300, 660],
  [400, 660],
  [400, 700],
  [100, 700],
  [100, 660],
  [200, 660],
  [200, 40],
  [100, 40],
];

async function fontFile(options: { family: string; style?: string; glyphs: opentype.Glyph[]; weight?: number }) {
  const dir = await mkdtemp(join(tmpdir(), 'asset-measure-font-'));
  temporary.push(dir);
  const file = join(dir, 'fixture.ttf');
  const font = new opentype.Font({
    familyName: options.family,
    styleName: options.style ?? 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    ...(options.weight ? { weightClass: options.weight } : {}),
    glyphs: [new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() }), ...options.glyphs],
  });
  await writeFile(file, Buffer.from(font.toArrayBuffer()));
  return file;
}

// The New Game Fonts step filters by these categories, so each one must come from the font's own outlines when its
// names and OS/2 class say nothing (true of every Kenney font).
describe('measureFont categories', () => {
  it('reads a straight-edged grid font as pixel and gives its native size', async () => {
    const file = await fontFile({
      family: 'Fixture Blocks',
      glyphs: [
        glyph('I', [rect(250, 0, 375, 625)]),
        glyph('a', [rect(125, 0, 500, 375)]),
        glyph('A', [rect(0, 0, 625, 625)]),
      ],
    });
    const measured = await measureFont(file);
    expect(measured.categories).toContain('pixel');
    expect(measured.pixel_font_px).toBe(8);
    expect(measured.categories).not.toContain('serif');
  });

  it('reads a pixel font whose edges are stored as barely bowed curves as pixel, with no exact size', async () => {
    const path = new opentype.Path();
    path.moveTo(100, 0);
    path.lineTo(200, 0);
    path.quadraticCurveTo(204, 350, 200, 700);
    path.lineTo(100, 700);
    path.quadraticCurveTo(96, 350, 100, 0);
    path.close();
    const crt = new opentype.Glyph({ name: 'I', unicode: 73, advanceWidth: 600, path });
    const measured = await measureFont(await fontFile({ family: 'Fixture Terminal', glyphs: [crt] }));
    expect(measured.categories).toContain('pixel');
    expect(measured.pixel_font_px).toBeNull();
  });

  it('tells serif from sans by the feet on the I', async () => {
    const curved = glyph('o', [], true);
    const serif = await measureFont(await fontFile({ family: 'Fixture Book', glyphs: [glyph('I', [serifI]), curved] }));
    const sans = await measureFont(
      await fontFile({ family: 'Fixture Grotesk', glyphs: [glyph('I', [rect(200, 0, 300, 700)]), curved] }),
    );
    expect(serif.categories).toEqual(['serif']);
    expect(sans.categories).toEqual(['sans']);
  });

  it('reads a stem tapering to points at both ends as display lettering', async () => {
    const tapered: Shape = [
      [250, 0],
      [300, 100],
      [300, 600],
      [250, 700],
      [200, 600],
      [200, 100],
    ];
    const measured = await measureFont(
      await fontFile({ family: 'Fixture Cut', glyphs: [glyph('I', [tapered]), glyph('o', [], true)] }),
    );
    expect(measured.categories).toEqual(['display']);
  });

  it('reads capitals that wander off the baseline as handwritten', async () => {
    const wobbly = [...'HIELTFN'].map((char, index) =>
      glyph(char, [rect(100, index % 2 ? -50 : 0, 200, index % 2 ? 650 : 700)]),
    );
    const measured = await measureFont(
      await fontFile({ family: 'Fixture Note', glyphs: [...wobbly, glyph('o', [], true)] }),
    );
    expect(measured.categories).toContain('handwritten');
    expect(measured.categories).not.toContain('sans');
  });

  it('reads a caps-only font as display and a family name hint as a category', async () => {
    const shared = glyph('A', [rect(0, 0, 500, 700)], true);
    const lower = new opentype.Glyph({ name: 'a', unicode: 97, advanceWidth: 600, path: shared.path });
    const measured = await measureFont(
      await fontFile({ family: 'Fixture Narrow', glyphs: [shared, lower, glyph('I', [rect(200, 0, 300, 700)])] }),
    );
    expect(measured.categories).toEqual(expect.arrayContaining(['display', 'condensed', 'sans']));
  });

  it('records italic and weight so the step knows which faces exist', async () => {
    const curved = glyph('o', [], true);
    const italic = await measureFont(await fontFile({ family: 'Fixture Book', style: 'Italic', glyphs: [curved] }));
    const bold = await measureFont(
      await fontFile({ family: 'Fixture Book', style: 'Bold', weight: 700, glyphs: [curved] }),
    );
    expect(italic.italic).toBe(true);
    expect(bold).toMatchObject({ italic: false, weight: 700 });
  });

  // A variable font is one file that reaches Bold, so the step offers the Bold toggle from its weight axis alone.
  it('records the weight axis range of a variable font', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asset-measure-font-'));
    temporary.push(dir);
    const file = join(dir, 'Variable.ttf');
    const font = new opentype.Font({
      familyName: 'Fixture Flex',
      styleName: 'Regular',
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      glyphs: [new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() })],
    });
    font.tables.fvar = {
      axes: [{ tag: 'wght', minValue: 100, defaultValue: 400, maxValue: 900, name: { en: 'Weight' } }],
      instances: [],
    };
    await writeFile(file, Buffer.from(font.toArrayBuffer()));

    expect((await measureFont(file)).weight_range).toEqual([100, 900]);
  });

  // Faces are grouped into families by name; two nameless fonts sharing a placeholder would offer one font's Bold
  // as the other's.
  it('names a font without a family name after its file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asset-measure-font-'));
    temporary.push(dir);
    const families: string[] = [];
    for (const name of ['First', 'Second']) {
      const font = new opentype.Font({
        familyName: ' ',
        styleName: 'Regular',
        unitsPerEm: 1000,
        ascender: 800,
        descender: -200,
        glyphs: [new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() })],
      });
      for (const table of Object.values(font.names) as Array<Record<string, unknown>>) {
        delete table.fontFamily;
        delete table.preferredFamily;
        delete table.fullName;
      }
      const file = join(dir, `${name}.ttf`);
      await writeFile(file, Buffer.from(font.toArrayBuffer()));
      families.push((await measureFont(file)).family);
    }
    expect(families).toEqual(['First', 'Second']);
  });
});
