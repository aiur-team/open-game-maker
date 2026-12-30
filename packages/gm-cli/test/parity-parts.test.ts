import { describe, expect, it } from 'vitest';
import {
  CORNER,
  comparableParts,
  compareParts,
  cutOuts,
  parityImage,
  scoreParityFrame,
  partsOff,
} from '../src/look/parity-parts.js';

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

  it('says which parts are off and by how much', () => {
    const box = { x: 0, y: 0, w: 4, h: 4 };
    const fills: [string, string] = ['#74c8ed', '#70c4e9'];
    const image = { ssim: 0.9, meanColour: 4, fills, pass: false };
    const delta = { x: 0, y: 1, w: 0, h: 0 };
    const parts = {
      menu: { expected: box, actual: box, delta, image, pass: false },
      card: { expected: box, actual: null, error: 'missing or invalid box', pass: false },
      title: { expected: box, actual: box, delta, image, pass: true },
    };
    expect(partsOff(parts)).toEqual([
      'menu [x 0.00 y 1.00 w 0.00 h 0.00, likeness 0.900, colour 4.00 (mostly #74c8ed, app #70c4e9)]',
      'card [missing or invalid box]',
    ]);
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

  it('counts one part in place of the frame when the design is approved for that part alone', () => {
    const live = image(10);
    live.pixels[0] = 255;
    expect(scoreParityFrame({ card: box }, { card: box }, image(10), live, 'card').pass).toBe(true);
    live.pixels[(2 * 10 + 2) * 3] = 255;
    expect(scoreParityFrame({ card: box }, { card: box }, image(10), live, 'card')).toMatchObject({
      pass: false,
      image: { pass: false },
    });
  });

  it('measures parts from a box that stands at another place in the app', () => {
    const page = { x: 0, y: 0, w: 100, h: 100 };
    const [design, live] = cutOuts(
      { [CORNER]: { x: 10, y: 40.5, w: 30, h: 20 }, note: { x: 12, y: 50.5, w: 5, h: 5 } },
      { [CORNER]: { x: 5, y: 10, w: 30, h: 20 }, note: { x: 7, y: 23, w: 5, h: 5 } },
      page,
    );
    expect(design).toEqual({ crop: { x: 10, y: 40, w: 31, h: 21 }, parts: { note: { x: 2, y: 10.5, w: 5, h: 5 } } });
    expect(live).toEqual({ crop: { x: 5, y: 10, w: 31, h: 21 }, parts: { note: { x: 2, y: 13, w: 5, h: 5 } } });
    expect(() => cutOuts({ [CORNER]: box }, { [CORNER]: { ...box, x: 99 } }, page)).toThrow('not wholly on the page');
  });
});
