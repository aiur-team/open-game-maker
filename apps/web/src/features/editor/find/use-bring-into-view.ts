import { useEffect, useState } from 'react';

import { middleOf, useCanvasView } from '../canvas-view';
import { useEditorShell } from '../shell';
import { panBy } from '../tools/hand';
import { usePlacedThings } from '../tools/placed-things';

/** Room around a thing on the canvas, so that its handles show too. */
const EDGE_PX = 48;

/** Brings a thing into the part of the canvas that no bar covers, once the game says where it is. */
export function useBringIntoView() {
  const { compareRoot } = useEditorShell().editor;
  const { map } = usePlacedThings();
  const [goal, setGoal] = useState<string>();
  const isPlaced = useCanvasView(({ places }) => goal !== undefined && places.has(goal));
  useEffect(() => {
    if (goal === undefined || !compareRoot || !(map || isPlaced)) return;
    setGoal(undefined);
    const at = map ? map.middle(goal) : middleOf(compareRoot, goal);
    if (!at) return;
    const stage = compareRoot.getBoundingClientRect();
    const barOf = (selector: string) => document.querySelector(`.ogm-board.ev ${selector}`)?.getBoundingClientRect();
    const [bar, drawer, panel] = ['.ctop', '.drawer', '.rp'].map(barOf);
    const free = {
      left: stage.left,
      right: panel?.left ?? stage.right,
      top: bar?.bottom ?? stage.top,
      bottom: drawer?.top ?? stage.bottom,
    };
    const isWithin = (value: number, from: number, to: number) => value >= from + EDGE_PX && value <= to - EDGE_PX;
    if (isWithin(at.x, free.left, free.right) && isWithin(at.y, free.top, free.bottom)) return;
    const by = { x: (free.left + free.right) / 2 - at.x, y: (free.top + free.bottom) / 2 - at.y };
    if (map) map.pan(by);
    else panBy(by, stage);
  }, [goal, isPlaced, map !== undefined, compareRoot]);
  return setGoal;
}
