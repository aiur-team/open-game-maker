import { afterEach, describe, expect, it, vi } from 'vitest';

import { glideCover, glideTiles, measureCovers, type TileRects } from './flip';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('portaled stage and stalled glides', () => {
  it('finds a fixed spotlight portaled into the stage outside the grid', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const screen = document.createElement('div');
    screen.className = 'games-screen';
    screen.innerHTML = `
      <div class="games-grid"><div data-game-id="g_1" class="is-selected"></div></div>
      <div class="games-spotlight-stage">
        <div class="game-cell-spotlight" data-spotlight-game-id="g_1" style="position: fixed">
          <span class="game-cover-host"></span>
        </div>
      </div>`;
    document.body.append(screen);
    const grid = screen.querySelector<HTMLElement>('.games-grid')!;
    const cell = screen.querySelector<HTMLElement>('[data-game-id="g_1"]')!;
    const host = screen.querySelector<HTMLElement>('.game-cover-host')!;
    cell.animate = vi.fn();
    host.animate = vi.fn();
    cell.getBoundingClientRect = vi.fn(() => ({ left: 14, top: 78, bottom: 218, width: 260, height: 140 }) as DOMRect);
    host.getBoundingClientRect = vi.fn(() => ({ left: 300, top: 72, width: 520, height: 300 }) as DOMRect);
    const before: TileRects = new Map([['g_1', new DOMRect(14, 72, 260, 146)]]);
    expect(measureCovers(grid).get('g_1')?.rect).toMatchObject({ left: 300, top: 72, width: 520, height: 300 });
    glideTiles(grid, before);
    expect(cell.animate).not.toHaveBeenCalled();
    glideCover(grid, before, { id: 'g_1', rect: new DOMRect(14, 72, 260, 146) });
    expect(host.animate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ transform: `translate(-286px, 0px) scale(${260 / 520}, ${146 / 300})` }),
      ]),
      expect.anything(),
    );
    screen.remove();
  });

  it('cancels a stalled running glide after the safety timeout', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const cancel = vi.fn();
    const tile = document.createElement('div');
    tile.dataset.gameId = 'g_1';
    tile.animate = vi.fn(
      () => ({ finished: new Promise<void>(() => {}), playState: 'running', cancel }) as unknown as Animation,
    );
    tile.getBoundingClientRect = vi.fn(() => ({ left: 0, top: 20, bottom: 220, width: 400, height: 200 }) as DOMRect);
    const container = document.createElement('div');
    container.append(tile);
    glideTiles(container, new Map([['g_1', { left: 100, top: 30, width: 200, height: 100 } as DOMRect]]));
    expect(cancel).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
