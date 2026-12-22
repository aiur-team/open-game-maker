import { act, cleanup } from '@testing-library/react';
import type { CSSProperties } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { framePoint, thingAt, thingsBetween, useCanvasView, useThingBox } from './canvas-view';
import { renderEditor } from './shell/shell.testing';

vi.mock('../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;

/** A stage of 400x800 at 100,0 on the page, and the game's picture in it. */
function stageWith(picture?: DOMRect) {
  const stage = document.createElement('div');
  stage.getBoundingClientRect = () => rect(100, 0, 400, 800);
  if (picture) {
    const frame = document.createElement('div');
    frame.className = 'game-frame';
    frame.getBoundingClientRect = () => picture;
    stage.append(frame);
  }
  return stage;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useCanvasView.setState({ x: 0, y: 0, zoom: 1, places: new Map(), held: undefined });
});

describe('a point on the page', () => {
  it('is a part of the picture, wherever Hand has moved it', () => {
    expect(framePoint(stageWith(rect(100, 0, 400, 800)), { x: 200, y: 400 })).toEqual({ x: 0.25, y: 0.5 });
    expect(framePoint(stageWith(rect(-100, 100, 800, 1600)), { x: 100, y: 500 })).toEqual({ x: 0.25, y: 0.25 });
  });

  it('is nothing beside the picture', () => {
    const stage = stageWith(rect(300, 0, 400, 800));
    expect(framePoint(stage, { x: 299, y: 400 })).toBeUndefined();
    expect(framePoint(stage, { x: 300, y: 400 })).toEqual({ x: 0, y: 0.5 });
    expect(framePoint(undefined, { x: 1, y: 1 })).toBeUndefined();
  });
});

describe('the box around a thing', () => {
  function boxOf(id: string, size: 'portrait' | 'desktop') {
    let box: CSSProperties | undefined;
    const Probe = () => {
      box = useThingBox(id);
      return null;
    };
    renderEditor({
      size,
      compareRoot: document.body.appendChild(document.createElement('div')),
      slots: { canvas: Probe },
    });
    return () => box;
  }

  it('stands on its place, at the size the boards draw it', () => {
    useCanvasView.setState({ places: new Map([['brute', { x: 0.5, y: 0.25 }]]) });
    const phone = boxOf('brute', 'portrait')();
    expect(phone).toEqual({ left: 'calc(50% + -45px)', top: `calc(25% + ${-90 * 0.83}px)`, width: 90, height: 90 });
    cleanup();
    expect(boxOf('brute', 'desktop')()).toMatchObject({ left: 'calc(50% + -75px)', width: 150 });
  });

  it('goes with Hand and with the creator’s hand, and is nothing out of view', () => {
    useCanvasView.setState({ x: 10, y: 20, zoom: 2, places: new Map([['brute', { x: 0.5, y: 0.25 }]]) });
    const box = boxOf('brute', 'portrait');
    expect(box()).toEqual({
      left: 'calc(100% + -80px)',
      top: `calc(50% + ${20 - 180 * 0.83}px)`,
      width: 180,
      height: 180,
    });
    act(() => useCanvasView.setState({ held: { ids: ['brute'], x: 30, y: 0 } }));
    expect(box()?.left).toBe('calc(100% + -50px)');
    act(() => useCanvasView.setState({ places: new Map() }));
    expect(box()).toBeUndefined();
  });
});

describe('things on the page', () => {
  /* On a phone a box is 90 pixels and its middle is 30 above the thing's place. */
  const places = new Map([
    ['near', { x: 0.25, y: 0.25 }],
    ['far', { x: 0.375, y: 0.25 }],
    ['low', { x: 0.25, y: 0.75 }],
  ]);

  it('are found by the box that holds a point, the nearest first', () => {
    const stage = stageWith();
    useCanvasView.setState({ places });
    expect(thingAt(stage, { x: 200, y: 170 }, 'portrait')).toBe('near');
    expect(thingAt(stage, { x: 240, y: 170 }, 'portrait')).toBe('far');
    expect(thingAt(stage, { x: 200, y: 400 }, 'portrait')).toBeUndefined();
    /* Moved 200 right and down, and twice the size. */
    useCanvasView.setState({ x: 200, y: 200, zoom: 2 });
    expect(thingAt(stage, { x: 500, y: 540 }, 'portrait')).toBe('near');
  });

  it('are found between two corners, in any order', () => {
    const stage = stageWith();
    useCanvasView.setState({ places });
    expect(thingsBetween(stage, { x: 300, y: 300 }, { x: 150, y: 100 }, 'portrait')).toEqual(['near', 'far']);
    expect(thingsBetween(stage, { x: 150, y: 100 }, { x: 220, y: 700 }, 'portrait')).toEqual(['near', 'low']);
    expect(thingsBetween(stage, { x: 400, y: 400 }, { x: 450, y: 450 }, 'portrait')).toEqual([]);
  });
});
