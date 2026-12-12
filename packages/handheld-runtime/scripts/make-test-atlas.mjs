import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const assets = new URL('../test/conformance/assets/', import.meta.url);
// The synthetic sprites and hand-drawn glyphs in these fixtures are CC0.
const colors = [
  [237, 54, 78],
  [60, 215, 191],
  [244, 176, 67],
  [72, 117, 235],
  [241, 225, 188],
  [151, 66, 215],
];

// Every 16-pixel cell has four distinct quadrants so a crop or reflection
// changes the frame. The first cell is opaque; other cells exercise blending.
const atlas = new PNG({ width: 256, height: 256 });
for (let y = 0; y < atlas.height; y++) {
  for (let x = 0; x < atlas.width; x++) {
    const column = x >> 4;
    const row = y >> 4;
    const quadrant = ((y & 8) ? 2 : 0) + ((x & 8) ? 1 : 0);
    const color = colors[(column + row * 3 + quadrant) % colors.length];
    const alpha = column === 0 && row === 0 ? 255 : [255, 0, 128, 255][quadrant];
    atlas.data.set([...color, alpha], (y * atlas.width + x) * 4);
  }
}
function writePng(name, image) {
  writeFileSync(new URL(name, assets), PNG.sync.write(image));
}
writePng('atlas-256.png', atlas);

const rows = [
  ['#...#', '...','.###.', '..#..'],
  ['#...#', '.#.', '#...#', '..#..'],
  ['#...#', '...', '....#', '#.#.#'],
  ['#####', '##.', '...#.', '.###.'],
  ['#...#', '.#.', '..#..', '..#..'],
  ['#...#', '.#.', '.....', '.#.#.'],
  ['#...#', '###', '..#..', '#...#'],
];
const font = new PNG({ width: 24, height: 7 });
for (const [y, row] of rows.entries()) {
  for (const [cell, glyph] of row.entries()) {
    for (const [x, bit] of [...glyph].entries()) {
      if (bit === '#') font.data.set([255, 255, 255, 255], (y * font.width + cell * 6 + x) * 4);
    }
  }
}
writePng('ogm-pixel-8.png', font);
writePng('too-wide.png', new PNG({ width: 513, height: 1 }));
