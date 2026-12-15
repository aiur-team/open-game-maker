import type { ActionFrame, PointerControls } from '@ogm/contracts/input';

export const arrows: Record<string, readonly [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, -1],
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
};

export const neutralPad = { x: 0, y: 0, primary: false, secondary: false, drag: false, zoom: 0 };

export function mouseButtons(buttons: number, dragging: boolean) {
  const primary = !!(buttons & 1);
  return { primary, secondary: !!(buttons & 2), drag: primary && dragging };
}

export function samplePointerGamepad(frame: ActionFrame, controls: PointerControls, previous: typeof neutralPad) {
  const actions = frame.actions;
  const stick = actions[controls.position];
  const zoom = actions[controls.zoom];
  const next = {
    x: typeof stick === 'object' ? stick.x : 0,
    y: typeof stick === 'object' ? stick.y : 0,
    primary: actions[controls.primary] === true,
    secondary: actions[controls.secondary] === true,
    drag: actions[controls.drag] === true,
    zoom: typeof zoom === 'number' ? Math.sign(zoom) : 0,
  };
  const moving = next.x !== 0 || next.y !== 0;
  const zoomed = next.zoom !== 0 && next.zoom !== previous.zoom;
  const started =
    (moving && previous.x === 0 && previous.y === 0) ||
    zoomed ||
    (next.primary && !previous.primary) ||
    (next.secondary && !previous.secondary) ||
    (next.drag && !previous.drag);
  return { next, started, zoomed };
}
