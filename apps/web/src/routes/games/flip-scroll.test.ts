import { afterEach, expect, it, vi } from 'vitest';

import { glideCover, measureCovers } from './flip';

afterEach(() => vi.unstubAllGlobals());

it('keeps the returning cover in place when browser Back restores page scroll', async () => {
  vi.stubGlobal('scrollY', 120);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const container = document.createElement('div');
  container.innerHTML =
    '<div data-game-id="g_1"><div class="game-cell-spotlight" style="position: fixed"><span class="game-cover-host"></span></div></div>';
  document.body.append(container);
  const cell = container.firstElementChild as HTMLElement;
  const host = container.querySelector<HTMLElement>('.game-cover-host')!;
  let cellScale = 1;
  cell.getBoundingClientRect = () => new DOMRect(0, 0, 400 * cellScale, 400 * cellScale);
  host.getBoundingClientRect = () => new DOMRect(0, 80, 200, 200);
  const cover = measureCovers(container).get('g_1')!;
  expect(cover.fixedScroll).toEqual({ x: 0, y: 120 });

  cell.replaceChildren(host);
  host.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  const setKeyframes = vi.fn();
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  host.animate = vi.fn(() => ({ effect: { setKeyframes }, finished }) as unknown as Animation);
  glideCover(container, new Map([['g_1', new DOMRect(0, 120, 200, 200)]]), cover);

  cellScale = 0.75;
  vi.stubGlobal('scrollY', 0);
  window.dispatchEvent(new Event('scroll'));
  expect(setKeyframes).toHaveBeenCalledWith([
    expect.objectContaining({ transform: 'translate(0px, 0px) scale(2, 2)' }),
    expect.objectContaining({ transform: 'none' }),
  ]);
  finish();
  await finished;
  await Promise.resolve();
  await Promise.resolve();
  window.dispatchEvent(new Event('scroll'));
  expect(setKeyframes).toHaveBeenCalledTimes(1);
  container.remove();
});
