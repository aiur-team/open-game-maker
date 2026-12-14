import type { Font } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { fontFamilies } from '../src/index.js';

const face = (ref: string, font: Partial<Font>) => ({
  ref,
  font: { family: 'Book', style: 'Regular', glyph_ranges: [], formats: ['ttf'], italic: false, ...font } as Font,
});

// The Fonts step shows a Bold or Italic button only when pressing it changes the text, so a family needs both sides
// of the switch: a lone "Kenney Bold" family is just a heavy font, with nothing to toggle to.
describe('fontFamilies', () => {
  it('offers bold and italic when the family ships regular, bold and italic faces', () => {
    const [family] = fontFamilies([
      face('b', { style: 'Bold', weight: 700, categories: ['sans'] }),
      face('r', { weight: 400, categories: ['serif'] }),
      face('i', { style: 'Italic', weight: 400, italic: true }),
    ]);
    expect(family).toMatchObject({
      family: 'Book',
      categories: ['serif'],
      bold: true,
      italic: true,
      bold_italic: false,
    });
    expect(family!.faces.map((entry) => entry.ref)).toEqual(['b', 'r', 'i']);
  });

  it('offers bold italic only when an italic face reaches bold weight', () => {
    const faces = [face('r', { weight: 400 }), face('b', { style: 'Bold', weight: 700 })];
    const lightItalic = face('i', { style: 'Italic', weight: 400, italic: true });
    const boldItalic = face('bi', { style: 'Bold Italic', weight: 700, italic: true });
    expect(fontFamilies([...faces, lightItalic, boldItalic])[0]).toMatchObject({ bold_italic: true });
    expect(fontFamilies([...faces, lightItalic])[0]).toMatchObject({ bold_italic: false });
  });

  it('offers bold from a variable font whose weight axis reaches 600', () => {
    const [family] = fontFamilies([face('v', { weight: 400, weight_range: [400, 900] })]);
    expect(family).toMatchObject({ bold: true, italic: false });
  });

  it('offers neither for a single heavy face or a lone italic', () => {
    expect(fontFamilies([face('b', { weight: 700 })])[0]).toMatchObject({ bold: false, italic: false });
    expect(fontFamilies([face('i', { italic: true })])[0]).toMatchObject({ bold: false, italic: false });
  });

  it('keeps families apart and sorted by name', () => {
    const families = fontFamilies([face('z', { family: 'Zed' }), face('a', { family: 'Alpha' })]);
    expect(families.map((family) => family.family)).toEqual(['Alpha', 'Zed']);
  });
});
