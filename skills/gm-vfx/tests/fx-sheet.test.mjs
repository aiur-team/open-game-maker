/* node --test skills/gm-vfx/tests/fx-sheet.test.mjs: the preview sheet must be a valid PNG, because a broken file
 * makes the worker's "look at the options" step silently show nothing. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

import { encodePng } from '../scripts/fx-sheet.mjs';

test('encodePng writes a PNG signature, IHDR size and the exact pixels', () => {
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128]);
  const png = encodePng(2, 1, rgba);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 2);
  assert.equal(png.readUInt32BE(20), 1);
  const idatLength = png.readUInt32BE(33);
  assert.equal(png.toString('ascii', 37, 41), 'IDAT');
  const raw = inflateSync(png.subarray(41, 41 + idatLength));
  assert.deepEqual([...raw], [0, ...rgba]);
  assert.equal(png.toString('ascii', png.length - 8, png.length - 4), 'IEND');
});
