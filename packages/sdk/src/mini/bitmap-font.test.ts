import { describe, expect, it, vi } from 'vitest';

import { createBitmapText, type BitmapFontDefinition } from './bitmap-font.js';

const definition: BitmapFontDefinition = {
  family: 'ogm-pixel-8',
  size: 8,
  lineHeight: 10,
  ascent: 7,
  atlas: 'ogm-pixel-8.png',
  glyphs: { A: [1, 2, 2, 3, -1, 1, 4], '?': [4, 0, 1, 2, 0, 0, 3], ' ': [0, 0, 0, 0, 0, 0, 2] },
};

function setup() {
  const canvas = document.createElement('canvas');
  const makeCanvas = vi.fn(() => canvas);
  const raw = { fillStyle: '#123456', drawImage: vi.fn() };
  const tint = {
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    globalCompositeOperation: '',
    fillStyle: '',
  };
  const text = createBitmapText(
    raw as unknown as CanvasRenderingContext2D,
    makeCanvas,
    () => tint as unknown as CanvasRenderingContext2D,
  );
  const atlas = document.createElement('canvas');
  atlas.width = 5;
  atlas.height = 5;
  return { text, raw, tint, makeCanvas, canvas, atlas };
}

describe('Mini bitmap text', () => {
  it('draws registered glyphs at integer size multiples with offsets, fallback and alignment', () => {
    const { text, raw, tint, canvas, atlas } = setup();
    text.register(definition, atlas);
    text.font = '16px ogm-pixel-8';
    text.textAlign = 'center';
    text.textBaseline = 'middle';

    text.fillText('AΩ ', 20, 30);

    expect(tint.drawImage).toHaveBeenCalledOnce();
    expect(tint.drawImage).toHaveBeenCalledWith(atlas, 0, 0);
    expect(tint.fillStyle).toBe('#123456');
    expect(tint.globalCompositeOperation).toBe('source-in');
    expect(tint.fillRect).toHaveBeenCalledWith(0, 0, 5, 5);
    expect(raw.drawImage.mock.calls).toEqual([
      [canvas, 1, 2, 2, 3, 9, 22, 4, 6],
      [canvas, 4, 0, 1, 2, 19, 20, 2, 4],
    ]);
  });

  it('restores font state and reuses one atlas canvas when tint changes', () => {
    const { text, raw, tint, makeCanvas, canvas, atlas } = setup();
    text.register(definition, atlas);
    text.save();
    text.font = '16px ogm-pixel-8';
    text.textAlign = 'right';
    text.textBaseline = 'top';
    text.restore();
    text.restore();

    expect(text.font).toBe('8px ogm-pixel-8');
    expect(text.textAlign).toBe('start');
    expect(text.textBaseline).toBe('alphabetic');
    text.fillText('AA', 10, 10);
    expect(raw.drawImage).toHaveBeenNthCalledWith(1, canvas, 1, 2, 2, 3, 9, 4, 2, 3);
    expect(tint.fillRect).toHaveBeenCalledOnce();

    raw.fillStyle = '#abcdef';
    text.fillText('A', 10, 10);
    expect(tint.fillStyle).toBe('#abcdef');
    expect(tint.fillRect).toHaveBeenCalledTimes(2);
    expect(makeCanvas).toHaveBeenCalledOnce();
  });

  it('rejects a closed atlas even when a tinted copy is cached', () => {
    const { text, raw } = setup();
    const atlas = {
      width: 5,
      height: 5,
      close() {
        this.width = this.height = 0;
      },
    };
    text.register(definition, atlas);
    text.fillText('A', 0, 0);
    atlas.close();

    expect(() => text.fillText('A', 0, 0)).toThrow(new TypeError('mini subset: fillText() needs an open bitmap atlas'));
    expect(raw.drawImage).toHaveBeenCalledOnce();
  });

  it('rejects platform fonts, invalid arguments and glyphs outside the atlas', () => {
    const { text, makeCanvas, atlas } = setup();
    expect(() => text.fillText('A', 0, 0)).toThrow('fillText() needs a registered bitmap font');
    expect(() => text.register({ ...definition, glyphs: { A: [0, 0, 6, 5, 0, 0, 6] } }, atlas)).toThrow(
      'registerBitmapFont() has out-of-bounds metrics',
    );
    text.register(definition, atlas);
    expect(() => (text.font = '8px sans-serif')).toThrow(
      'font needs an integer size multiple of a registered bitmap font',
    );
    expect(() => (text.font = '9px ogm-pixel-8')).toThrow(TypeError);
    expect(() => (text.textAlign = 'end')).toThrow('textAlign');
    expect(() => (text.textBaseline = 'bottom')).toThrow('textBaseline');
    expect(() => text.fillText('A', 0.5, 1)).toThrow('fillText() needs text and integer x and y');
    expect(() => Reflect.apply(text.fillText, text, ['A', 0, 0, 20])).toThrow('fillText()');
    expect(makeCanvas).not.toHaveBeenCalled();
  });
});
