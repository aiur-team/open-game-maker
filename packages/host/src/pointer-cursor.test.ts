import type { ActionFrame, PointerControls } from '@ogm/contracts/input';
import { describe, expect, it } from 'vitest';

import { PointerCursor, normalizePointer, type PointerRect } from './pointer-cursor.js';

const bindings = {
  position: 'cursor',
  primary: 'click',
  secondary: 'context',
  drag: 'drag',
  zoom: 'zoom',
} satisfies PointerControls;
const visible = { left: 100, top: 100, width: 800, height: 400 } satisfies PointerRect;

describe('host pointer cursor', () => {
  it('uses the fitted game rectangle and clamps a captured drag at its edge', () => {
    expect(normalizePointer(500, 300, visible)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePointer(1200, 580, visible)).toEqual({ x: 1, y: 1 });
    expect(normalizePointer(40, 90, visible)).toEqual({ x: 0, y: 0 });
  });

  it('moves relatively and cancels the held drag exactly once', () => {
    const frames: ActionFrame[] = [];
    const cursor = new PointerCursor(bindings, 0, (frame) => frames.push(frame));
    cursor.update('touch', { drag: true });
    cursor.moveBy('touch', 200, -100, visible);
    expect(cursor.state.dragFrom).toEqual({ x: 0.5, y: 0.5 });
    expect(cursor.state.position).toEqual({ x: 0.75, y: 0.25 });
    cursor.cancel();
    cursor.cancel();
    expect(frames.map(({ actions, cancelPending }) => [actions.drag, !!cancelPending])).toEqual([
      [true, false],
      [true, false],
      [false, true],
    ]);
    expect(frames.at(-1)?.actions).toEqual({
      cursor: { x: 0.75, y: 0.25 },
      click: false,
      context: false,
      drag: false,
      zoom: 0,
    });
  });

  it('keeps the active source until a held press is released or cancelled', () => {
    const frames: ActionFrame[] = [];
    const cursor = new PointerCursor(bindings, 0, (frame) => frames.push(frame));
    cursor.update('gamepad', { primary: true });
    cursor.moveBy('pointer', 200, -100, visible);
    cursor.tap('keyboard', 'secondary');
    cursor.zoom('pointer', -15);
    expect(cursor.state).toMatchObject({ source: 'gamepad', primary: true, position: { x: 0.5, y: 0.5 } });
    expect(frames).toHaveLength(1);
    cursor.cancel();
    cursor.tap('keyboard', 'secondary');
    cursor.zoom('keyboard', 50);
    expect(
      frames.map(({ source, actions, cancelPending }) => [
        source,
        actions.click,
        actions.context,
        actions.zoom,
        !!cancelPending,
      ]),
    ).toEqual([
      ['gamepad', true, false, 0, false],
      ['gamepad', false, false, 0, true],
      ['keyboard', false, true, 0, false],
      ['keyboard', false, false, 0, false],
      ['keyboard', false, false, 1, false],
      ['keyboard', false, false, 0, false],
    ]);
  });
});
