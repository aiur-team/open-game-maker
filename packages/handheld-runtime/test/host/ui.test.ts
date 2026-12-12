import { expect, it } from 'vitest';

import { overlayCommands } from '../../js/host/ui.js';

it('draws the shared pause hint only when the game requests it during play', () => {
  const frame = { selected: 0, started: true, confirm: 'east' as const };
  const hidden = overlayCommands(320, 240, { ...frame, surface: 'playing', pauseHint: false });
  const visible = overlayCommands(320, 240, { ...frame, surface: 'playing', pauseHint: true });
  const paused = overlayCommands(320, 240, { ...frame, surface: 'paused', pauseHint: true });

  expect(hidden).toEqual([]);
  expect(visible[0]).toMatchObject({ x: 295, y: 5, w: 20, h: 20 });
  const strokes = new Set(visible.slice(1).map(({ x }) => x));
  expect(strokes.size).toBe(2);
  expect(paused).not.toContainEqual(visible[0]);
});
