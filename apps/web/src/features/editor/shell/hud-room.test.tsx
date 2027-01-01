import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useHudRoom } from './hud-room';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const at = (element: Element, left: number, top: number, width: number, height: number) =>
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));

/* A phone held upright: the two rows of the bar end at 128, the tools at 64. */
function editor(tray?: [number, number]) {
  const workspace = document.body.appendChild(document.createElement('div'));
  workspace.className = 'edit-workspace';
  workspace.innerHTML =
    '<div class="ogm-board ev"><div class="ctop"></div><nav class="tools"></nav></div>' +
    '<div class="game-stage"><div class="game-frame"></div></div>';
  const board = workspace.querySelector('.ogm-board')!;
  const frame = workspace.querySelector<HTMLElement>('.game-frame')!;
  at(frame, 0, 0, tray ? 844 : 390, tray ? 390 : 844);
  at(board.querySelector('.ctop')!, 0, 0, 390, 128);
  at(board.querySelector('.tools')!, 10, 132, 54, 238);
  if (tray)
    at(
      board.appendChild(Object.assign(document.createElement('section'), { className: 'rp' })),
      tray[0],
      0,
      tray[1],
      300,
    );
  return { stage: workspace.querySelector<HTMLElement>('.game-stage')!, frame };
}

it('leaves the HUD the room below the bar and right of the tools while edited, and none in play (#5174)', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const { stage, frame } = editor();
  const { rerender, unmount } = renderHook(({ editing }) => useHudRoom(stage, editing), {
    initialProps: { editing: true },
  });
  expect(frame.style.getPropertyValue('--game-hud-top')).toBe('136px');
  expect(frame.style.getPropertyValue('--game-hud-left')).toBe('72px');
  expect(frame.style.getPropertyValue('--game-hud-right')).toBe('0px');
  rerender({ editing: false });
  expect(frame.style.getPropertyValue('--game-hud-top')).toBe('');
  unmount();
});

it('keeps clear of a tray at the side, and leaves no room where less than 140 pixels are left', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const wide = editor([500, 344]);
  renderHook(() => useHudRoom(wide.stage, true));
  expect(wide.frame.style.getPropertyValue('--game-hud-right')).toBe('352px');
  document.body.replaceChildren();
  const narrow = editor([200, 644]);
  renderHook(() => useHudRoom(narrow.stage, true));
  expect(narrow.frame.style.getPropertyValue('--game-hud-top')).toBe('');
});
