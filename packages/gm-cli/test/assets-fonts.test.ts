import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

function fontBytes(family: string, style: string, weight = 400, variable = false): Buffer {
  const path = new opentype.Path();
  path.moveTo(100, 0);
  path.quadraticCurveTo(300, 350, 100, 700);
  path.close();
  const font = new opentype.Font({
    familyName: family,
    styleName: style,
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    weightClass: weight,
    glyphs: [
      new opentype.Glyph({ name: '.notdef', advanceWidth: 500, path: new opentype.Path() }),
      new opentype.Glyph({ name: 'o', unicode: 111, advanceWidth: 600, path }),
    ],
  });
  if (variable) {
    font.tables.fvar = {
      axes: [{ tag: 'wght', minValue: 100, defaultValue: 400, maxValue: 900, name: { en: 'Weight' } }],
      instances: [],
    };
  }
  return Buffer.from(font.toArrayBuffer());
}

// The catalog line is what the New Game Fonts step is built from: a family's filters and the toggles it can offer.
describe('gm assets fonts', () => {
  it('lists each family once with its faces and the toggles they allow, skipping duplicate copies', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'pack-a'), { recursive: true });
    mkdirSync(join(root, 'pack-b'), { recursive: true });
    writeFileSync(join(root, 'pack-a', 'Book-Regular.ttf'), fontBytes('Book', 'Regular'));
    writeFileSync(join(root, 'pack-a', 'Book-Bold.otf'), fontBytes('Book', 'Bold', 700));
    writeFileSync(join(root, 'pack-a', 'Book-Italic.ttf'), fontBytes('Book', 'Italic'));
    writeFileSync(join(root, 'pack-b', 'Book-Regular.ttf'), fontBytes('Book', 'Regular'));
    writeFileSync(join(root, 'pack-b', 'Plain.ttf'), fontBytes('Plain', 'Regular'));
    writeFileSync(join(root, 'pack-b', 'notes.txt'), 'not a font');

    const result = await gm(['assets', 'fonts', '.'], { cwd: root });

    expect(result.code).toBe(0);
    expect(result.out).toEqual(['Book  -  Bold,Italic,Regular  bold,italic', 'Plain  -  Regular  -']);
  });

  // A pack's static copy of a face must not hide the variable build of it scanned later: its axis is the Bold toggle.
  it('keeps the variable copy of a duplicate face whatever the scan order', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'a-static'), { recursive: true });
    mkdirSync(join(root, 'b-variable'), { recursive: true });
    writeFileSync(join(root, 'a-static', 'Flex-Regular.ttf'), fontBytes('Flex', 'Regular'));
    writeFileSync(join(root, 'b-variable', 'Flex.ttf'), fontBytes('Flex', 'Regular', 400, true));

    const result = await gm(['assets', 'fonts', '.', '--json'], { cwd: root });

    expect(JSON.parse(result.out[0]!)).toMatchObject({ family: 'Flex', bold: true });
    expect(JSON.parse(result.out[0]!).faces).toEqual([
      expect.objectContaining({ ref: join('b-variable', 'Flex.ttf') }),
    ]);
  });

  it('prints one JSON object per family with --json', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'Book-Regular.ttf'), fontBytes('Book', 'Regular'));
    writeFileSync(join(root, 'Book-Italic.ttf'), fontBytes('Book', 'Italic'));

    const result = await gm(['assets', 'fonts', '.', '--json'], { cwd: root });

    expect(JSON.parse(result.out[0]!)).toMatchObject({ family: 'Book', bold: false, italic: true, bold_italic: false });
  });
});
