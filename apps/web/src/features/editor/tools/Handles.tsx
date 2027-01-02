import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { useEditorSize } from '../shell/size';
import type { PagePoint } from '../canvas-view';
import type { Held } from './placed-things';
import { usePress, type Drag } from './press';

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** What one arrow key moves a thing in hand, in pixels, and turns it, in degrees. */
const STEP_PX = 16;
const STEP_DEGREES = 15;

type Grip = { step(x: number, y: number): void; drop(): void; cancel(): void };

/** A handle in the keyboard's or the controller's hand: Enter takes it, the arrows use it, Enter drops it. */
function useGrip(take: (handle: Element) => Grip) {
  const held = useRef<Grip>(undefined);
  const [grabbed, setGrabbed] = useState(false);
  const letGo = (how: 'drop' | 'cancel') => {
    held.current?.[how]();
    held.current = undefined;
    setGrabbed(false);
  };
  useEffect(() => () => held.current?.cancel(), []);
  return {
    'aria-pressed': grabbed,
    onClick(event: MouseEvent) {
      if (event.detail !== 0) return;
      if (held.current) return letGo('drop');
      held.current = take(event.currentTarget);
      setGrabbed(true);
    },
    onKeyDown(event: KeyboardEvent) {
      if (!held.current) return;
      const step = ARROWS[event.key];
      if (step) held.current.step(...step);
      else if (event.key === 'Escape') letGo('cancel');
      else return;
      event.preventDefault();
      event.stopPropagation();
    },
    onBlur: () => letGo('cancel'),
  };
}

const middleOf = (element: Element): PagePoint => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

/** V2PlaceDrop's left handle. */
export function MoveHandle({ carry }: { carry(from: PagePoint): Drag }) {
  const press = usePress((at) => ({ drag: () => carry(at) }));
  const grip = useGrip((handle) => {
    const from = middleOf(handle);
    let at = from;
    const drag = carry(from);
    return {
      step(x, y) {
        at = { x: at.x + x * STEP_PX, y: at.y + y * STEP_PX };
        drag.move(at);
      },
      drop: () => drag.end(at),
      cancel: () => drag.cancel(),
    };
  });
  return (
    <GlassBoardButton className="hdl move" aria-label="Move" {...press} {...grip}>
      <svg
        viewBox="0 0 24 24"
        width={18}
        height={18}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
      </svg>
    </GlassBoardButton>
  );
}

/** Where the turn handle rests on the ring, from its right end down the front (glass-editor-canvas.css). */
const REST_DEGREES = 30;

/**
 * The handle on the ring: it rests on the ring's front toward its right end, and goes around the ring with the finger, and the
 * thing turns with it (Kevin, 2027-01-01, #5174). The angle is taken in the ring's own proportions, so a flat ring
 * turns as evenly as a round one.
 *
 * On a phone, and for a finger at any size, only left and right count: "dragging the handle left should rotate left" (the
 * creator, 2027-01-02, #5150). The ring is flat, so a finger just over its middle would go around the back, the other
 * way.
 */
export function TurnHandle({ turn }: { turn(): Held<number> }) {
  const isPhone = useEditorSize() !== 'desktop';
  const orbit = useRef<HTMLDivElement>(null);
  const [by, setBy] = useState(0);
  const take = () => {
    const held = turn();
    let degrees = 0;
    const end = (how: 'drop' | 'cancel') => {
      setBy(0);
      held[how]();
    };
    return {
      add(more: number) {
        degrees += more;
        setBy(degrees);
        held.to(degrees);
      },
      drop: () => end('drop'),
      cancel: () => end('cancel'),
    };
  };
  const press = usePress((from, by) => ({
    drag() {
      const ring = orbit.current?.getBoundingClientRect();
      const { x, y } = orbit.current ? middleOf(orbit.current) : from;
      const [rx, ry] = [Math.max(1, (ring?.width ?? 2) / 2), Math.max(1, (ring?.height ?? 2) / 2)];
      const angle = (at: PagePoint) => (Math.atan2((at.y - y) / ry, (at.x - x) / rx) * 180) / Math.PI;
      const held = take();
      if (isPhone || by === 'finger') {
        /* From the front to an end of the ring is a quarter turn, as around it, and it goes on past the end. */
        const perPixel = 90 / rx;
        let at = from.x;
        return {
          move({ x }) {
            held.add((at - x) * perPixel);
            at = x;
          },
          end: held.drop,
          cancel: held.cancel,
        };
      }
      let last = angle(from);
      return {
        move(at) {
          const now = angle(at);
          /* The short way round, so that passing the left side is no full turn back. */
          held.add(((now - last + 540) % 360) - 180);
          last = now;
        },
        end: held.drop,
        cancel: held.cancel,
      };
    },
  }));
  const grip = useGrip(() => {
    const held = take();
    return { step: (x, y) => held.add((x + y) * STEP_DEGREES), drop: held.drop, cancel: held.cancel };
  });
  return (
    <div
      ref={orbit}
      className="orbit"
      style={by ? ({ '--turn': `${REST_DEGREES + by}deg` } as CSSProperties) : undefined}
    >
      <GlassBoardButton className="hdl turn" aria-label="Rotate" {...press} {...grip}>
        <svg
          viewBox="0 0 24 24"
          width={18}
          height={18}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 12a8 8 0 1 1-2.3-5.7" />
          <path d="M20 4v5h-5" />
        </svg>
      </GlassBoardButton>
    </div>
  );
}
