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

const logo = { width: 16, height: 8 } as ImageBitmap;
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
    [320, 240],
    [376, 280],
  ])('renders the signed match states at %i × %i logical pixels', (width, height) => {
    const { render, context, fillText } = surface(width, height);
    const choices = [
      { id: 'solo', label: 'Play' },
      { id: 'online', label: 'Play online' },
      { id: 'nearby', label: 'Play nearby' },
    ] as const;
    render({ ...library, focus: 1, match: { kind: 'choices', game: 'chase', focus: 1, choices } });
    const controls = fillText.mock.calls.filter(([text]) => choices.some(({ label }) => text === label));
    const draw = context.drawImage.mock.calls.find(([image]) => image === logo)!;
    const logoCenter = Number(draw[2]) + Number(draw[4]) / 2;
    expect(controls.map(([label]) => label)).toEqual(choices.map(({ label }) => label));
    expect(controls.every(([, x, y]) => x > Number(draw[1]) + Number(draw[3]) && Math.abs(y - logoCenter) <= 1)).toBe(
      true,
    );

    const join = {
      kind: 'rooms',
      title: 'Play nearby',
      label: 'Wi-Fi · Home',
      mode: 'nearby',
      rows: [
        { id: 'host', label: 'Host a match', icon: 'host' },
        { id: 'room:ada', label: "Ada's Mini", icon: 'room', detail: 'Blobs VS Blocks', seats: '1/2' },
        { id: 'room:sam', label: "Sam's Mini", icon: 'room', detail: 'Blobs VS Blocks', seats: '1/2' },
        { id: 'room:jo', label: "Jo's Mini", icon: 'room', detail: 'Blobs VS Blocks', seats: '2/2', disabled: true },
      ],
      focus: 0,
    } as const;
    fillText.mockClear();
    render({ ...library, library: false, title: join.title, match: join });
    expect(fillText).toHaveBeenCalledWith('Wi-Fi · Home', expect.any(Number), expect.any(Number));
    expect(fillText).toHaveBeenCalledWith('1/2', expect.any(Number), expect.any(Number));
    expect(fillText.mock.calls.some(([label]) => label === "Jo's Mini")).toBe(width === 376);
    render({ ...library, library: false, title: join.title, match: { ...join, focus: 3 } });
    expect(fillText).toHaveBeenCalledWith("Jo's Mini", expect.any(Number), expect.any(Number));

    fillText.mockClear();
    render({
      ...library,
      library: false,
      title: 'Blobs VS Blocks',
      match: {
        kind: 'waiting',
        title: 'Blobs VS Blocks',
        code: 'K7QX',
        seats: [{ name: 'Kevin', local: true, ready: true }, null],
        confirm: 'Ready',
      },
    });
    const glyphs = fillText.mock.calls.map(([label]) => label);
    expect(glyphs).toEqual(expect.arrayContaining(['Room code', 'K', '7', 'Q', 'X', 'Kevin', 'Waiting for a player']));
  });

  it.each([
    {
      width: 320,
      height: 240,
      iconX: 30,
      iconY: 58,
      iconWidth: 48,
      iconHeight: 24,
      pad: 7,
      focusY: 34,
      markW: 28,
      markH: 17,
      titleSize: 10,
    },
    {
      width: 376,
      height: 280,
      iconX: 34,
      iconY: 66,
      iconWidth: 64,
      iconHeight: 32,
      pad: 9,
      focusY: 38,
      markW: 35,
      markH: 21,
      titleSize: 12,
    },
  ])(
    'draws one grouped logo list on the $width × $height logical panel',
    ({ width, height, iconX, iconY, iconWidth, iconHeight, pad, focusY, markW, markH, titleSize }) => {
      const { render, context, rectangles, fillText, register } = surface(width, height);
      render(library);

      expect(context.drawImage).toHaveBeenNthCalledWith(1, { width, height }, 0, 0, width, height);
      expect(context.drawImage).toHaveBeenNthCalledWith(2, { width: markW, height: markH }, pad, 5, markW, markH);
      expect(context.drawImage).toHaveBeenNthCalledWith(3, logo, iconX, iconY, iconWidth, iconHeight);
      expect(rectangles).toContainEqual({ x: pad, y: focusY, w: 2, h: 1, color: '#6fd6b4' });
      expect(
        rectangles.filter(({ w, h, color }) => w === width - 2 * pad && h > 1 && color === 'rgba(14,13,20,0.30)'),
      ).toHaveLength(2);
      expect(fillText).not.toHaveBeenCalledWith('OGM', expect.any(Number), expect.any(Number));
      expect(fillText).not.toHaveBeenCalledWith('Dot Chase', expect.any(Number), expect.any(Number));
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

  it('keeps the focused game visible when the list scrolls and falls back to its title without artwork', () => {
    const { render, fillText } = surface(320, 240);
    const games = Array.from({ length: 12 }, (_, index) => ({ label: `Game ${index + 1}`, kind: 'game' as const }));
    render({ ...library, rows: [...games, ...library.rows.slice(2)], focus: games.length - 1 });
    expect(fillText).toHaveBeenCalledWith('Game 12', expect.any(Number), expect.any(Number));
    expect(fillText).not.toHaveBeenCalledWith('Game 1', expect.any(Number), expect.any(Number));
  });

  it('uses the largest fitted integer scale for small game artwork', () => {
    const { render, context } = surface(376, 280);
    const smallLogo = { width: 5, height: 2 } as ImageBitmap;
    render({ ...library, rows: library.rows.map((row) => (row.kind === 'game' ? { ...row, icon: smallLogo } : row)) });
    expect(context.drawImage).toHaveBeenCalledWith(smallLogo, 24, 65, 85, 34);
  });

  it('keeps an unpaired settings screen and focused controls visible', () => {
    const { render, fillText, rectangles, context } = surface(640, 480);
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
    expect(context.drawImage).toHaveBeenCalledTimes(1);
  });
});
