import { describe, expect, it, vi } from 'vitest';
import type { MiniCanvas, MiniContext } from '../../sdk/src/mini/shim.js';
import { createPlayerRenderer, type PlayerView } from '../js/player/render.js';

function surface(width: number, height: number) {
  const fillText = vi.fn<MiniContext['fillText']>();
  const rectangles: { x: number; y: number; w: number; h: number; color: string }[] = [];
  const context = {
    fillStyle: '',
    fillText,
    fillRect(x: number, y: number, w: number, h: number) {
      rectangles.push({ x, y, w, h, color: this.fillStyle });
    },
    drawImage: vi.fn(),
  };
  const canvas = { width, height, getContext: () => context } as unknown as MiniCanvas;
  const register = vi.fn();
  const decode = vi.fn((bytes: ArrayBuffer) => {
    const view = new DataView(bytes);
    expect(view.getUint32(0)).toBe(0x89504e47);
    return { width: view.getUint32(16), height: view.getUint32(20) } as ImageBitmap;
  });
  return { render: createPlayerRenderer(canvas, register, decode), context, rectangles, fillText, register };
}

const logo = { width: 32, height: 32 } as ImageBitmap;
const library: PlayerView = {
  title: 'Library',
  library: true,
  account: 'Kevin',
  wifi: true,
  battery: 76,
  rows: [
    { label: 'Update all', kind: 'update', count: 2 },
    { label: 'Dot Chase', kind: 'game', icon: logo, detail: 'v1.3', badge: 'Update ready' },
    { label: 'Settings', kind: 'settings', split: true },
    { label: 'Sync scores', kind: 'sync', split: true },
  ],
  focus: 0,
  confirm: 'east',
  confirmHint: 'Update',
  backHint: 'Quit',
};

describe('Player artwork and list cards', () => {
  it.each([
    { width: 640, height: 480, iconX: 26, iconY: 126, focusX: 11, focusY: 49, cardSpan: 618, titleSize: 20 },
    { width: 752, height: 560, iconX: 34, iconY: 151, focusX: 15, focusY: 57, cardSpan: 722, titleSize: 24 },
  ])(
    'draws the library at $width × $height',
    ({ width, height, iconX, iconY, focusX, focusY, cardSpan, titleSize }) => {
      const { render, context, rectangles, fillText, register } = surface(width, height);
      render(library);

      expect(context.drawImage).toHaveBeenNthCalledWith(
        1,
        { width: width / 2, height: height / 2 },
        0,
        0,
        width,
        height,
      );
      expect(context.drawImage).toHaveBeenNthCalledWith(2, logo, iconX, iconY);
      expect(rectangles).toContainEqual(expect.objectContaining({ x: focusX, w: cardSpan, color: '#6fd6b4' }));
      expect(rectangles.some(({ y, color }) => y === focusY && color === '#6fd6b4')).toBe(true);
      expect(fillText).toHaveBeenCalledWith('Dot Chase', expect.any(Number), expect.any(Number));
      expect(fillText).toHaveBeenCalledWith('v1.3', expect.any(Number), expect.any(Number));
      expect(fillText).toHaveBeenCalledWith('Update ready', expect.any(Number), expect.any(Number));
      const [settings, sync] = fillText.mock.calls.filter(([label]) => label === 'Settings' || label === 'Sync scores');
      expect(settings?.[2]).toBe(sync?.[2]);
      expect(settings?.[1]).toBeLessThan(sync![1]);
      expect(register).toHaveBeenCalledWith(
        expect.objectContaining({ family: `player-${titleSize}`, size: titleSize }),
        expect.any(Object),
      );
    },
  );

  it('keeps an unpaired settings screen and focused controls visible', () => {
    const { render, fillText, rectangles } = surface(640, 480);
    render({
      ...library,
      title: 'Settings',
      library: false,
      account: null,
      rows: [
        { label: 'Confirm button', segments: { labels: ['As printed', 'Right', 'Bottom'], selected: 2 } },
        { label: 'Players', detail: 'Ada, Sam', chevron: true },
        { label: 'Wi-Fi', detail: 'Off', chevron: true },
        { label: 'Not paired' },
        { label: 'Download updates', toggle: true },
      ],
      confirm: 'south',
      confirmHint: 'Change',
      backHint: 'Back',
    });

    for (const label of ['Confirm button', 'Bottom', 'Ada, Sam', 'Off', 'Not paired', 'Change', 'Back']) {
      expect(fillText).toHaveBeenCalledWith(label, expect.any(Number), expect.any(Number));
    }
    expect(rectangles).toContainEqual(expect.objectContaining({ w: 56, color: '#94d742' }));
    expect(rectangles.every(({ x, y, w, h }) => [x, y, w, h].every(Number.isInteger))).toBe(true);
  });

  it.each([640, 752])('draws QR modules with an integer scale and four-module border at %i px', (width) => {
    const { render, fillText, rectangles } = surface(width, width === 640 ? 480 : 560);
    const modules = Array.from({ length: 57 }, (_, row) =>
      Array.from({ length: 57 }, (_, col) => (row === 0 && col === 0) || (row === 56 && col === 56)),
    );
    render({
      ...library,
      library: false,
      title: 'Save QR',
      rows: [],
      saveQr: { modules, message: 'Open scanner on phone' },
      confirmHint: 'Start frames',
      backHint: 'Cancel',
    });

    const paper = rectangles.find(({ color }) => color === '#ffffff');
    const ink = rectangles.filter(({ color }) => color === '#000000');
    expect(paper).toBeDefined();
    const { x, y, w, h } = paper!;
    const scale = w / 65;
    expect(scale).toBeGreaterThan(0);
    expect(Number.isInteger(scale)).toBe(true);
    expect(h).toBe(w);
    expect(ink).toEqual([
      { color: '#000000', x: x + 4 * scale, y: y + 4 * scale, w: scale, h: scale },
      { color: '#000000', x: x + 60 * scale, y: y + 60 * scale, w: scale, h: scale },
    ]);
    expect(fillText).toHaveBeenCalledWith('Open scanner on phone', expect.any(Number), expect.any(Number));
  });
});
