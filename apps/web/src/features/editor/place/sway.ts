import { useEffect, useRef } from 'react';

import type { PagePoint } from '../canvas-view';

/** Degrees. A thing hangs from the hand like a load from a crane, lightly. */
const MOST = 14;
/** How far it goes on swinging in a hand that rests. */
const REST = 2.5;
/** Degrees a second for each page pixel the hand moves. */
const PUSH = 1.4;
const PULL = 60;
const DRAG = 5;
/** The longest step of the sum. A page that was away for longer goes on from there. */
const STEP = 1 / 60;

/** Degrees clockwise, and degrees a second. */
export type Sway = { angle: number; speed: number };

/** The swing `seconds` later, once the hand went `moved` pixels to the right: what hangs from it stays behind. */
export function swung({ angle, speed }: Sway, moved: number, seconds: number, clock: number): Sway {
  const dt = Math.min(STEP, seconds);
  const pull = REST * Math.sin(clock * 2.4) - angle;
  const next = speed + moved * PUSH + (pull * PULL - speed * DRAG) * dt;
  const to = angle + next * dt;
  return Math.abs(to) > MOST ? { angle: Math.sign(to) * MOST, speed: 0 } : { angle: to, speed: next };
}

/**
 * Lets the picture in an element sway from a hand at `at`: the element gets `--sway`. Someone who asked for less motion
 * gets none.
 */
export function useSway(at: PagePoint, active = true) {
  const element = useRef<HTMLDivElement>(null);
  const hand = useRef(at);
  hand.current = at;
  useEffect(() => {
    const swinging = element.current;
    if (!active || !swinging || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let sway: Sway = { angle: 0, speed: 0 };
    let last: number | undefined;
    let from = hand.current.x;
    let clock = 0;
    let request = requestAnimationFrame(function step(now) {
      request = requestAnimationFrame(step);
      const seconds = last === undefined ? 0 : (now - last) / 1000;
      const { x } = hand.current;
      sway = swung(sway, x - from, seconds, (clock += seconds));
      [last, from] = [now, x];
      swinging.style.setProperty('--sway', `${sway.angle.toFixed(2)}deg`);
    });
    return () => {
      cancelAnimationFrame(request);
      swinging.style.removeProperty('--sway');
    };
  }, [active]);
  return element;
}
