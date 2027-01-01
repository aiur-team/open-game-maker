import { create } from 'zustand';

import type { EditorPointed } from '@ogm/contracts/browser';

/** One thing or spot pointed at, before it has its number: the number is its place in the list. */
export type Point = DistributiveOmit<EditorPointed, 'mark'> & { name?: string };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type PointArea = { screen: [number, number, number, number]; inside: number };

type Pointing = {
  on: boolean;
  points: readonly Point[];
  area?: PointArea;
  /** Lets the game go on, at the moment it stood still. */
  release?: (resume: boolean) => void;
};

/** What is pointed at in the running game for the next message of its chat (#4467). Pointing changes nothing. */
export const usePointing = create<Pointing>()(() => ({ on: false, points: [] }));

const same = (a: Point, b: Point) =>
  'spot' in a || 'spot' in b ? false : a.id !== undefined && a.id === b.id && a.canvas === b.canvas;

/** The game stands still while the person points, however many holds there are. */
export function startPointing(hold: (() => (resume: boolean) => void) | undefined) {
  if (usePointing.getState().on) return;
  usePointing.setState({ on: true, release: hold?.() });
}

/** Pointing ends: by Send, Escape, the orb or leaving the page. The game always goes on; the marks stay for Send. */
export function stopPointing() {
  const { release } = usePointing.getState();
  usePointing.setState({ on: false, release: undefined });
  release?.(true);
}

/** Adds a point, or takes one that is pointed at already away, so the numbers stay those the words use. */
export function togglePoint(point: Point) {
  const { points } = usePointing.getState();
  const at = points.findIndex((other) => same(other, point));
  usePointing.setState({
    points: at === -1 ? [...points, point].slice(0, 12) : points.filter((_, index) => index !== at),
  });
}

/** A box round these things: they are pointed at instead of what was before. */
export function pointArea(points: readonly Point[], area: PointArea) {
  usePointing.setState({ points: points.slice(0, 12), area: { ...area, inside: Math.min(points.length, 12) } });
}

/** Takes away the point with this number, or the area. */
export function unpoint(mark?: number) {
  usePointing.setState(({ points }) =>
    mark === undefined ? { points: [], area: undefined } : { points: points.filter((_, index) => index !== mark - 1) },
  );
}

/** After Send: nothing is pointed at, and the game goes on. */
export function clearPointing() {
  stopPointing();
  usePointing.setState({ points: [], area: undefined });
}
