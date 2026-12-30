import { describe, expect, it } from 'vitest';
import { comparableParts, compareParts, parityImage, scoreParityFrame } from '../src/look/parity-parts.js';

const image = (value: number) => ({ width: 10, height: 10, pixels: Buffer.alloc(300, value) });
const box = { x: 1, y: 1, w: 4, h: 4 };

describe('design parity', () => {
  it('fails missing parts and geometry beyond two pixels', () => {
    const results = compareParts({ board: box, score: box }, { board: { ...box, x: 4 } }, image(10), image(10));
    expect(results.board).toMatchObject({ pass: false, delta: { x: 3 } });
    expect(results.score).toMatchObject({ pass: false, error: 'missing or invalid box' });
    expect(compareParts({ board: box }, { board: { ...box, x: 3 } }, image(10), image(10)).board).toMatchObject({
      pass: true,
    });
  });

  it('fails colour differences even when shape is unchanged', () => {
    expect(parityImage(image(10), image(10), box)).toMatchObject({ pass: true, meanColour: 0 });
    expect(parityImage(image(10), image(30), box)).toMatchObject({ pass: false, meanColour: 20 });
    expect(() => parityImage(image(10), image(10), { ...box, x: -1 })).toThrow();
  });

  it("leaves out a board's own mark that runs off its page, never a declared part", () => {
    const off = { x: 1, y: 8, w: 4, h: 4 };
    const compared = comparableParts({ board: box, list: off, row: off }, { row: {} }, image(10));
    expect(Object.keys(compared)).toEqual(['board', 'row']);
    expect(compareParts(compared, { board: box, row: off }, image(10), image(10)).row?.pass).toBe(false);
  });

  it('requires annotated parts and a matching whole frame', () => {
    expect(scoreParityFrame({}, {}, image(10), image(10)).pass).toBe(false);
    expect(scoreParityFrame({ board: box }, { board: box }, image(10), image(10))).toMatchObject({
      pass: true,
      parts: { board: { pass: true } },
    });
    const live = image(10);
    live.pixels[0] = 255;
    const result = scoreParityFrame({ board: box }, { board: box }, image(10), live);
    expect(result.parts.board?.pass).toBe(true);
    expect(result.image.pass).toBe(false);
  });
});
