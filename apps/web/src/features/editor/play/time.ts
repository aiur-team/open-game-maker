import { useEffect, useRef, useState } from 'react';

import { freezePlayMode } from '../../../lib/input/gamepad';
import type { GameFrameController } from '../frame';

export const SPEEDS = [
  { rate: 0.25, sign: '¼', name: 'Quarter speed' },
  { rate: 0.5, sign: '½', name: 'Half speed' },
  { rate: 1, sign: '1', name: 'Full speed' },
] as const;
type Speed = (typeof SPEEDS)[number]['rate'];

export type PlayTime = {
  paused: boolean;
  speed: Speed;
  pause(): void;
  goOn(): void;
  step(): void;
  setSpeed(speed: Speed): void;
};

/**
 * How fast the test runs (issue 4441), for as long as its play lasts: each play starts at full speed. Nothing in a build
 * whose clock cannot be slowed, nor where there is no play panel or the creator does not play alone.
 */
export function usePlayTime(frame: GameFrameController | undefined, open: boolean): PlayTime | undefined {
  const offered = open && frame?.supports?.('time') === true;
  const [{ paused, speed }, setState] = useState<{ paused: boolean; speed: Speed }>({ paused: false, speed: 1 });
  const slowed = useRef(false);
  useEffect(() => {
    if (!offered) return;
    return () => {
      if (slowed.current) frame?.setTime?.(1);
      slowed.current = false;
      setState({ paused: false, speed: 1 });
    };
  }, [frame, offered]);
  const stopped = offered && paused;
  useEffect(() => (stopped ? freezePlayMode() : undefined), [stopped]);
  if (!offered) return undefined;
  const change = (next: { paused: boolean; speed: Speed }) => {
    slowed.current = next.paused || next.speed !== 1;
    frame?.setTime?.(next.paused ? 0 : next.speed);
    setState(next);
  };
  return {
    paused,
    speed,
    pause: () => change({ paused: true, speed }),
    goOn: () => change({ paused: false, speed }),
    step: () => void frame?.setTime?.(0, 1),
    setSpeed: (next) => change({ paused, speed: next }),
  };
}
