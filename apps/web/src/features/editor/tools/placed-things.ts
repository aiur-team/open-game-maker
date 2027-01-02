import type { CSSProperties } from 'react';

import {
  editorItems,
  editorSubcategories,
  type EditorCategory,
  type GameManifest,
  thingOf,
  withThing,
  type Thing,
  type ThingChange,
} from '@ogm/contracts/browser';

import { pushToast } from '../../../lib/notify/slice';
import { BOX_PX, useCanvasView, type PagePoint } from '../canvas-view';
import type { AssetsChip } from '../place/approved-assets';
import { useEditorShell, type EditorShell, type EditorSize } from '../shell';
import { usePlace } from '../scenes/scene-here';
import { createStableId, type EditorIntent } from '../transactions';
import { arenaThings } from './arena-things';
import { hereThings } from './here-things';
import { levelThings } from './level-things';
import { useScenePieces } from './scene-things';

export type Position = [number, number, number];
export type Axis = 0 | 1 | 2;

/** Something placed on the canvas, and which of the boards' two handles it has. A piece of a map scene is its asset. */
export type PlacedThing = {
  id: string;
  label: string;
  moves: boolean;
  turns: boolean;
  asset?: string;
  /** What it is one of, as `ThingRef` says it. */
  kind: string;
  /** What the creator gave it: its lock, its size. */
  thing: Thing;
  /** Where it stands and the ways it can go, in steps of so much. A scene counts in cells. */
  spot: { position: Position; ground: readonly Axis[]; raise?: Axis; step: number };
  /** Which way it looks, where it can turn: in degrees, or one of the ways it is drawn. */
  facing?: number | { now: string; ways: readonly string[] };
  /** The wave it comes in, only in an arena whose game plays waves. */
  wave?: number;
  /** The chip it was placed from, which declares its size and its fields, and what it has in those. */
  chip?: AssetsChip;
  data: Record<string, unknown>;
};

/** What a thing holds beside its place. */
export type Own = {
  facing?: number | string;
  /** 1 is the same as none. */
  wave?: number;
  thing?: ThingChange | ((now: Thing) => ThingChange);
  data?: Data | ((now: Data) => Data);
};
type Data = Record<string, unknown>;

/** What a thing has in its fields after a change, which can be another for each. */
export const dataAfter = (data: NonNullable<Own['data']>, now: unknown): Data =>
  typeof data === 'function' ? data(isRecord(now) ? now : {}) : data;

/** The holder of a thing after a change of what the creator gave it, which can be another for each. */
export const withOwn = <T extends object>(holder: T, change: NonNullable<Own['thing']>): T =>
  withThing(holder, typeof change === 'function' ? change(thingOf(holder)) : change);

/**
 * Copies of things, each made from what it holds: none is locked, and those that were a group are one of their own. A
 * copy of one thing of a group is in none.
 */
export function unlockedCopies<T extends object>(holders: readonly T[]): T[] {
  const groups = holders.map((holder) => thingOf(holder).group);
  const made = new Map<string, string>();
  for (const [index, group] of groups.entries())
    if (group !== undefined && groups.indexOf(group) !== index && !made.has(group)) made.set(group, newGroup());
  return holders.map((holder, index) => withThing(holder, { locked: undefined, group: made.get(groups[index] ?? '') }));
}
export const newGroup = () => createStableId('g_');

/** Something in the creator's hand. */
export type Held<Change> = {
  /** Show it changed by this much since it was taken. */
  to(change: Change): void;
  /** Leave it so, as one step for Undo. */
  drop(): void;
  /** Put it back. */
  cancel(): void;
};

/** How many copies, and the thing they go beside when not beside themselves. */
export type CopyHow = { times?: number; near?: string };

export type PlacedThings = {
  /** Nothing of a thing can be changed now, and what went wrong. */
  disabled: boolean;
  error?: string;
  /** What to follow on the canvas. */
  ids: readonly string[];
  /** Every thing there is, or every one of a kind. A scene leaves its ground out unless it is asked for. */
  all(kind?: string): readonly string[];
  thing(id: string | undefined): PlacedThing | undefined;
  /** Every thing, of any kind, that the creator gave something like this. */
  marked(is: (thing: Thing) => boolean): readonly string[];
  remove(ids: readonly string[]): void;
  /** Take things in hand at a page point, the first of them by the finger. They move by page pixels. */
  move(ids: readonly string[], at: PagePoint): Held<PagePoint>;
  /** Take a thing to turn it, in degrees clockwise. */
  turn(id: string): Held<number>;
  /** Take things to move them by this much of the game's own space. */
  shift(ids: readonly string[]): Held<Position>;
  /** Puts a thing somewhere else, from where it is by then. */
  put(id: string, to: (from: Position) => Position): void;
  set(ids: readonly string[], change: Own): void;
  /** Copies things beside themselves, or beside another, as one step, and selects the copies. */
  copy(ids: readonly string[], how?: CopyHow): void | Promise<void>;
  /** Moves things to the nearest free spots beside another, as one step: all of them or none. Says whether it did. */
  moveBeside(ids: readonly string[], near: string): Promise<boolean>;
  /** Shows a change in the running game before it is saved. */
  preview?(ids: readonly string[], change: Own): Pick<EditorIntent, 'doc' | 'patches'>;
};

/** The things with what is selected of them. */
export type CanvasThings = PlacedThings & {
  selection: readonly string[];
  select(ids: readonly string[]): void;
  readOnly: boolean;
  /** An open map says itself which thing is at a page point, which are between two, and where one's `.ent` is. */
  map?: {
    at(point: PagePoint): string | undefined;
    between(from: PagePoint, to: PagePoint): readonly string[];
    box(id: string): CSSProperties | undefined;
    /** The middle of one on the page, and the map moved by this many page pixels. */
    middle(id: string): PagePoint | undefined;
    pan(by: PagePoint): void;
  };
};

const NOTHING_HELD = { to: () => {}, drop: () => {}, cancel: () => {} };
const NOTHING: PlacedThings = {
  disabled: true,
  ids: [],
  all: () => [],
  thing: () => undefined,
  marked: () => [],
  remove: () => {},
  move: () => NOTHING_HELD,
  turn: () => NOTHING_HELD,
  shift: () => NOTHING_HELD,
  put: () => {},
  set: () => {},
  copy: () => {},
  moveBeside: async () => false,
};

/** Everything of the kind that is selected, if that is one. */
export function alike({ all, selection, thing }: CanvasThings): readonly string[] {
  const kinds = new Set(selection.map((id) => thing(id)?.kind));
  const [kind] = kinds;
  return kinds.size === 1 && kind !== undefined ? all(kind) : [];
}

/** Selects things, here and in the running game. */
export function useSelect() {
  const { editor, sessionStore } = useEditorShell();
  return (ids: readonly string[]) => {
    sessionStore.getState().setSelection(ids);
    editor.frame?.select(ids);
  };
}

export const sayLocked = ({ label }: PlacedThing) => pushToast(`${label} is locked.`);
export const sayNoRoom = (what = 'a copy') => pushToast(`There is no room for ${what} here.`);

/** A locked thing stays where it is and is not deleted. Its other values can change. */
function guarded(things: CanvasThings): CanvasThings {
  const locked = (id: string) => things.thing(id)?.thing.locked === true;
  return {
    ...things,
    thing(id) {
      const thing = things.thing(id);
      return thing?.thing.locked ? { ...thing, moves: false, turns: false } : thing;
    },
    remove(ids) {
      const stays = ids.find(locked);
      const goes = ids.filter((id) => !locked(id));
      if (stays !== undefined) sayLocked(things.thing(stays)!);
      if (goes.length) things.remove(goes);
    },
    move: (ids, at) =>
      things.move(
        ids.filter((id) => !locked(id)),
        at,
      ),
    shift: (ids) => things.shift(ids.filter((id) => !locked(id))),
    put: (id, to) => void (locked(id) || things.put(id, to)),
    moveBeside: (ids, near) =>
      things.moveBeside(
        ids.filter((id) => !locked(id)),
        near,
      ),
  };
}

/**
 * What the tools act on: the pieces of the open map scene or of the place the player stands in, the things in the open arena, which a level's test chip opens
 * too, or the level's own.
 */
export function usePlacedThings(): CanvasThings {
  const shell = useEditorShell();
  const pieces = useScenePieces();
  const place = usePlace()?.open;
  const select = useSelect();
  if (pieces) return guarded(pieces);
  const { arena, session } = shell.editor;
  const level = shell.category?.canvas === 'level' ? levelThings(shell) : NOTHING;
  const things = place ? hereThings(shell, place) : arena?.active ? arenaThings(shell) : level;
  return guarded({ ...things, select, selection: session.selection, readOnly: session.readOnly });
}

/** The label of the card a thing was placed from. An id is unique in its category only, so the open one goes first. */
export const cardLabel = ({ categories, category }: EditorShell, id: string): string | undefined =>
  (category ? [category, ...categories] : categories).flatMap(editorItems).find((item) => item.id === id)?.label;

/** A thing's rotation once it is turned: in 3D, seen from above, degrees count the other way around. */
export function turned(from: number | undefined, clockwise: number, { dimension }: GameManifest): number {
  const degrees = Math.round((from ?? 0) + (dimension === '2d' ? clockwise : -clockwise));
  return ((degrees % 360) + 360) % 360;
}

/** The chip that has this card. An approved asset has none of its own and is known by the chip it came from. */
export function chipOf(
  { categories, category }: EditorShell,
  has: (item: NonNullable<AssetsChip['items']>[number]) => boolean,
  { id, canvas }: { id?: string; canvas?: EditorCategory['canvas'] } = {},
): AssetsChip | undefined {
  return (category ? [category, ...categories] : categories)
    .filter((entry) => canvas === undefined || entry.canvas === canvas)
    .flatMap(editorSubcategories)
    .find(
      (entry): entry is AssetsChip => entry.kind === 'assets' && (entry.id === id || (entry.items ?? []).some(has)),
    );
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Page pixels from a thing to the spots around it, the nearest first, so that a copy does not stand in it. */
export function around(size: EditorSize): PagePoint[] {
  const reach = (BOX_PX[size] * useCanvasView.getState().zoom * 2) / 3;
  const ways = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ];
  return [1, 2].flatMap((ring) => ways.map(([x, y]) => ({ x: x! * reach * ring, y: y! * reach * ring })));
}

/** A place this much further. */
export const shifted = (position: Position, by: Position) =>
  position.map((value, axis) => Number((value + by[axis]!).toFixed(6))) as Position;

export const movedBy = (position: Position, from: Position, to: Position) =>
  position.map((value, axis) => value + to[axis]! - from[axis]!) as Position;

/** Whether one of these spots is one of those. */
export const isTaken = (spots: readonly Position[], by: readonly Position[]) =>
  spots.some((spot) => by.some((other) => spot.every((value, axis) => Math.abs(value - other[axis]!) < 0.001)));

/** Every thing would stand where it stands now. */
export const isWhereItWas = (
  things: readonly { id: string; position: Position }[],
  to: ReadonlyMap<string, Position>,
) => to.size === things.length && things.every(({ id, position }) => isTaken([position], [to.get(id)!]));
