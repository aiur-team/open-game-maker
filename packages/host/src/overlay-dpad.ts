import { originOf, type Hold } from './overlay-carry.js';
import { EDGE, STICK_TRAVEL } from './overlay-style.js';

/** The drawn pad's side; the touch area reaches DPAD_MARGIN further on every side. */
export const DPAD_SIZE = 144;
const DPAD_MARGIN = 24;
/* An SNES pad's proportions: each arm is about a third of the pad across. */
const ARM = 46;
/* From the pad's centre to each arm's point, which leaves an even 5px seam between neighbouring arms. */
const TIP = 3.5;
/* Eight directions: a straight one covers 50 degrees and a diagonal 40, so a straight line is easy to hold. */
const STRAIGHT = 50;
const DIAGONAL = 40;
/* The thumb goes this many degrees past a border before the direction changes, so it never flickers there. */
const HYSTERESIS = 5;
/* Closer to the centre than this the angle means nothing: a held direction stays. */
const CENTRE = 6;
/* A stick pushed less than this steers nothing yet. */
const CENTRED = CENTRE / STICK_TRAVEL;

const D = Math.SQRT1_2;
/** The eight directions clockwise from right, in screen space (down is +y). */
const DIRECTIONS = [
  { x: 1, y: 0, arms: ['right'] },
  { x: D, y: D, arms: ['right', 'down'] },
  { x: 0, y: 1, arms: ['down'] },
  { x: -D, y: D, arms: ['down', 'left'] },
  { x: -1, y: 0, arms: ['left'] },
  { x: -D, y: -D, arms: ['left', 'up'] },
  { x: 0, y: -1, arms: ['up'] },
  { x: D, y: -D, arms: ['up', 'right'] },
] as const;
const ARMS = [
  { name: 'up', turn: 0, left: (DPAD_SIZE - ARM) / 2, top: 0 },
  { name: 'left', turn: -90, left: 0, top: (DPAD_SIZE - ARM) / 2 },
  { name: 'right', turn: 90, left: DPAD_SIZE - ARM, top: (DPAD_SIZE - ARM) / 2 },
  { name: 'down', turn: 180, left: (DPAD_SIZE - ARM) / 2, top: DPAD_SIZE - ARM },
] as const;

/**
 * The direction (an index clockwise from right) for a thumb `x`, `y` from the pad's centre, given the one it already
 * holds. Every point has a direction; only a first touch on the very centre has none of its own.
 */
export function dpadDirection(x: number, y: number, held?: number): number | undefined {
  if (held !== undefined && Math.hypot(x, y) < CENTRE) return held;
  if (!x && !y) return undefined;
  const angle = (Math.atan2(y, x) * 180) / Math.PI;
  const off = (index: number) => Math.abs(((angle - index * 45 + 540) % 360) - 180);
  const half = (index: number) => (index % 2 ? DIAGONAL : STRAIGHT) / 2;
  if (held !== undefined && off(held) <= half(held) + HYSTERESIS) return held;
  return DIRECTIONS.findIndex((_, index) => off(index) <= half(index));
}

/** A closed path through `points`, each corner rounded by its own radius. */
function rounded(points: readonly (readonly [x: number, y: number, radius: number])[]): string {
  const toward = (from: readonly number[], to: readonly number[], by: number) => {
    const length = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!);
    return [0, 1].map((axis) => (from[axis]! + ((to[axis]! - from[axis]!) * by) / length).toFixed(2)).join(' ');
  };
  const corners = points.map((point, index) => {
    const before = points.at(index - 1)!;
    const after = points[(index + 1) % points.length]!;
    return `${toward(point, before, point[2])}Q${point[0]} ${point[1]} ${toward(point, after, point[2])}`;
  });
  return `M${corners.join('L')}Z`;
}

/** The up arm in a box of its own width: a square outer end and a point toward the pad's centre, below the box. */
export const DPAD_ARM_PATH = (() => {
  const point = DPAD_SIZE / 2 - TIP;
  const shoulder = point - ARM / 2;
  return rounded([
    [0.5, 0.5, 9],
    [ARM - 0.5, 0.5, 9],
    [ARM - 0.5, shoulder, 7],
    [ARM / 2, point, 7],
    [0.5, shoulder, 7],
  ]);
})();

/** Where DPAD_ARM_PATH goes in an SVG of the whole pad, one transform per arm. */
export const DPAD_ARMS = ARMS.map(
  ({ left, top, turn }) => `translate(${left} ${top}) rotate(${turn} ${ARM / 2} ${ARM / 2})`,
);

export interface DpadOptions {
  document: Document;
  action: string;
  label: string;
  side: 'left' | 'right';
  surface: string;
  rim: string;
  /** The host's own button, named for a screen reader. */
  createButton(label: string): HTMLButtonElement;
  shown(pad: HTMLElement): boolean;
  /** The direction under the thumb, or centred once it lifts. */
  onDirection(value: { x: number; y: number }): void;
}

/** The pad and its four arms as drawn, and the path of each. */
function drawDpad({ document, action, label, side, surface, rim, createButton }: DpadOptions) {
  const pad = document.createElement('div');
  pad.dataset.stick = action;
  pad.dataset.dpad = '';
  pad.dataset.ogmDpad = '';
  pad.dataset.side = side;
  pad.dataset.ogmSafeSide = side;
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', label);
  Object.assign(pad.style, {
    position: 'absolute',
    left: side === 'left' ? `${EDGE}px` : 'auto',
    right: side === 'right' ? `${EDGE}px` : 'auto',
    bottom: `${EDGE}px`,
    width: `${DPAD_SIZE}px`,
    height: `${DPAD_SIZE}px`,
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  const area = document.createElement('div');
  area.dataset.ogmDpadArea = '';
  Object.assign(area.style, { position: 'absolute', inset: `${-DPAD_MARGIN}px`, touchAction: 'none' });
  pad.append(area);

  const paths = new Map<string, SVGPathElement>();
  for (const arm of ARMS) {
    const button = createButton(`${label} ${arm.name}`);
    button.dataset.direction = arm.name;
    Object.assign(button.style, {
      position: 'absolute',
      left: `${arm.left}px`,
      top: `${arm.top}px`,
      width: `${ARM}px`,
      height: `${ARM}px`,
      padding: '0',
      border: '0',
      borderRadius: '0',
      background: 'none',
      touchAction: 'none',
    });
    button.innerHTML =
      `<svg viewBox="0 0 ${ARM} ${ARM}" aria-hidden="true" style="display:block;width:100%;height:100%;` +
      `overflow:visible;transform:rotate(${arm.turn}deg)"><path d="${DPAD_ARM_PATH}"/></svg>`;
    const path = button.querySelector('path')!;
    path.style.fill = surface;
    path.style.stroke = rim;
    paths.set(arm.name, path);
    pad.append(button);
  }
  return { pad, paths };
}

/**
 * The directional pad: four arms drawn like an SNES pad's, read as one touch area with eight directions and no dead
 * zone. It stays where it is drawn. `reset` lets go without reporting. `take` goes on with a finger that is already
 * down, in the direction it was steering.
 */
export function createDpad(options: DpadOptions): {
  pad: HTMLElement;
  reset(): void;
  pointer(): number | undefined;
  take(hold: Hold): HTMLElement;
} {
  const { surface, rim } = options;
  const { pad, paths } = drawDpad(options);
  let pointerId: number | undefined;
  let held: number | undefined;
  /* Where a finger taken over from elsewhere steers from, if its place on the drawn pad says another direction. */
  let origin: { x: number; y: number } | undefined;
  const show = (next: number | undefined) => {
    held = next;
    const arms: readonly string[] = next === undefined ? [] : DIRECTIONS[next]!.arms;
    for (const [name, path] of paths) {
      const pressed = arms.includes(name);
      path.style.fill = pressed ? rim : surface;
      path.parentElement!.parentElement!.toggleAttribute('data-pressed', pressed);
    }
  };
  const turn = (next: number | undefined) => {
    if (next === held) return;
    show(next);
    const { x, y } = next === undefined ? { x: 0, y: 0 } : DIRECTIONS[next]!;
    options.onDirection({ x, y });
  };
  const at = ({ clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
    const box = pad.getBoundingClientRect();
    const { x, y } = origin ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    /* A finger that steered nothing when it was taken over steers nothing until it moves. */
    if (origin && held === undefined && Math.hypot(clientX - x, clientY - y) < CENTRE) return undefined;
    return dpadDirection(clientX - x, clientY - y, held);
  };
  const capture = (id: number) => {
    pointerId = id;
    try {
      pad.setPointerCapture(id);
    } catch {
      /* Partial pointer capture support. */
    }
  };
  pad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (pointerId !== undefined || !options.shown(pad)) return;
    origin = undefined;
    capture(event.pointerId);
    /* Dead on the centre, the arm drawn under the finger wins, else up. */
    const arm = (event.target as Element).closest<HTMLElement>('[data-direction]')?.dataset.direction ?? 'up';
    turn(at(event) ?? DIRECTIONS.findIndex(({ arms }) => arms.length === 1 && arms[0] === arm));
  });
  pad.addEventListener('pointermove', (event) => {
    /* Captured, so a thumb that slides off the pad still steers by its angle until it lifts. */
    if (event.pointerId === pointerId && options.shown(pad)) turn(at(event));
  });
  const release = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointerId = undefined;
    turn(undefined);
  };
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointercancel', release);
  /* Only the pad's own: taking the touch over from an arm can end the arm's implicit capture. */
  pad.addEventListener('lostpointercapture', (event) => event.target === pad && release(event));
  pad.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
  return {
    pad,
    reset() {
      pointerId = undefined;
      show(undefined);
    },
    pointer: () => pointerId,
    take(hold) {
      const { clientX: x, clientY: y } = originOf(hold);
      const { value, finger } = hold;
      const direction = Math.hypot(value.x, value.y) < CENTRED ? undefined : dpadDirection(value.x, value.y);
      capture(finger.pointerId);
      origin = undefined;
      turn(direction);
      if (direction === undefined || at(finger) !== direction) origin = { x, y };
      return pad;
    },
  };
}
