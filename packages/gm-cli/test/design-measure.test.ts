import { describe, expect, it } from 'vitest';
import { edges, palette, regions } from '../src/design/measure.js';

describe('image measurements', () => {
  it('finds dominant colours and a rectangular colour region', () => {
    const width = 20,
      height = 20;
    const data = new Uint8Array(width * height * 3);
    for (let y = 4; y < 12; y++) for (let x = 5; x < 15; x++) data[(y * width + x) * 3] = 255;
    expect(palette(data, 8)).toEqual([
      { hex: '#000000', pixels: 320 },
      { hex: '#ff0000', pixels: 80 },
    ]);
    expect(edges(data, width, height)).toEqual({ x: [5, 15], y: [4, 12] });
    expect(regions(data, width, height)).toContainEqual({
      x: 5,
      y: 4,
      width: 10,
      height: 8,
      color: '#ff0000',
      pixels: 80,
    });
  });
  it('rejects invalid dimensions', () => {
    expect(() => regions(new Uint8Array(3), 2, 2)).toThrow('invalid RGB image dimensions');
  });
});

it('renders named editable boxes without embedding the source image', async () => {
  const { scaffold } = await import('../src/design/scaffold.js');
  const html = scaffold(20, 30, [
    {
      name: 'start',
      kind: 'text',
      x: 1,
      y: 2,
      width: 10,
      height: 8,
      color: '#ffffff',
      text: '<Play>',
      fontSize: 12,
      fontWeight: 700,
      borderRadius: 3,
      borderWidth: 2,
      borderColor: '#ff0000',
    },
  ]);
  expect(html).toContain('data-part="start"');
  expect(html).toContain('left:1px;top:2px;width:10px;height:8px');
  expect(html).toContain('&lt;Play&gt;');
  expect(html).toContain('border-radius:3px;border:2px solid #ff0000');
  expect(html).not.toContain('<img');
});

it('rejects duplicate names, missing font measurements and out-of-bounds vision parts', async () => {
  const { parseVision } = await import('../src/design/vision.js');
  const part = {
    name: 'title',
    kind: 'text',
    x: 0,
    y: 0,
    width: 10,
    height: 5,
    color: '#ffffff',
    fontSize: 5,
    fontWeight: 700,
  };
  const body = { background: '#000000', paletteRoles: ['background'], parts: [part] };
  expect(parseVision(JSON.stringify(body), 20, 20, 1).parts).toHaveLength(1);
  expect(() => parseVision(JSON.stringify({ ...body, parts: [part, part] }), 20, 20, 1)).toThrow();
  expect(() => parseVision(JSON.stringify({ ...body, parts: [{ ...part, width: 21 }] }), 20, 20, 1)).toThrow();
  expect(() =>
    parseVision(JSON.stringify({ ...body, parts: [{ ...part, fontSize: undefined }] }), 20, 20, 1),
  ).toThrow();
});

it('refines estimated panels to nearby measured edges without shifting text', async () => {
  const { refineParts } = await import('../src/design/refine.js');
  const data = new Uint8Array(20 * 20 * 3);
  for (let y = 4; y < 12; y++) for (let x = 5; x < 15; x++) data[(y * 20 + x) * 3] = 255;
  const panel = { name: 'panel', kind: 'panel' as const, x: 6, y: 5, width: 8, height: 6, color: '#ff0000' };
  const text = { ...panel, name: 'text', kind: 'text' as const };
  expect(refineParts([panel, text], data, 20, 20)).toEqual([{ ...panel, x: 5, y: 4, width: 10, height: 8 }, text]);
  // No edge nearby: the estimate stands.
  expect(refineParts([panel], new Uint8Array(20 * 20 * 3), 20, 20)).toEqual([panel]);
});

it('keeps a full-screen part on the image border instead of shrinking it inside its frame', async () => {
  const { refineParts } = await import('../src/design/refine.js');
  const data = new Uint8Array(40 * 40 * 3);
  for (let i = 0; i < 40; i++)
    for (const line of [2, 37]) {
      data[(i * 40 + line) * 3] = 255;
      data[(line * 40 + i) * 3] = 255;
    }
  const frame = { name: 'frame', kind: 'image' as const, x: 0, y: 0, width: 40, height: 40, color: '#000000' };
  expect(refineParts([frame], data, 40, 40)).toEqual([frame]);
});

it('records illustrated elements as asset requirements without rendering descriptions as HTML', async () => {
  const { scaffold } = await import('../src/design/scaffold.js');
  const { parseVision } = await import('../src/design/vision.js');
  const part = {
    name: 'hero',
    kind: 'image' as const,
    x: 1,
    y: 2,
    width: 10,
    height: 10,
    color: '#123456',
    assetDescription: 'smiling "blob" <sprite>',
  };
  const body = { background: '#000000', paletteRoles: ['background'], parts: [part] };
  expect(parseVision(JSON.stringify(body), 20, 20, 1).parts).toEqual([part]);
  expect(scaffold(20, 20, [part])).toContain('data-asset-needed="smiling &quot;blob&quot; &lt;sprite&gt;"');
  expect(() =>
    parseVision(JSON.stringify({ ...body, parts: [{ ...part, assetDescription: undefined }] }), 20, 20, 1),
  ).toThrow();
});
