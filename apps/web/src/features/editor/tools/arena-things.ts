import type { HeldEnd } from '@ogm/contracts/game';
import { editorSubcategories, thingOf, type ArenaPlacement } from '@ogm/contracts/browser';

import type { NormalizedPoint } from '../canvas';
import { framePoint, movedPlace, useCanvasView, type PagePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { showLanding } from './landing';
import {
  around,
  cardLabel,
  chipOf,
  dataAfter,
  isRecord,
  isTaken,
  movedBy,
  sayNoRoom,
  shifted,
  turned,
  unlockedCopies,
  withOwn,
  type Held,
  type PlacedThings,
  type Position,
} from './placed-things';

/** The most things an arena holds. */
const ARENA_MAX = 500;

/** What a thing is called: its card, or for an approved asset the chip it came from. */
const labelOf = (shell: EditorShell, { enemy, asset }: ArenaPlacement) =>
  (asset === undefined
    ? cardLabel(shell, enemy)
    : shell.categories.flatMap(editorSubcategories).find(({ id }) => id === enemy)?.label) ?? enemy;

const isInPicture = ({ x, y }: NormalizedPoint) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
const place = (id: string) => useCanvasView.getState().places.get(id);

/**
 * Copies things to the nearest spot the game takes, as far from each other as they are, and selects the copies. With
 * `move` the things go there themselves.
 */
async function copyBeside(
  { editor, sessionStore, size }: EditorShell,
  things: readonly ArenaPlacement[],
  beside: (thing: ArenaPlacement, from: NormalizedPoint, by: PagePoint) => Promise<Position | undefined>,
  { times = 1, near, move = false }: { times?: number; near?: ArenaPlacement; move?: boolean } = {},
) {
  const { arena, frame } = editor;
  const [first] = things;
  if (!first) return;
  const spots = (entries: readonly ArenaPlacement[]): Position[] => entries.map(({ position }) => position);
  const anchor = near ?? first;
  const moving = new Set(move ? things.map(({ id }) => id) : []);
  const others = (entries: readonly ArenaPlacement[]) => entries.filter(({ id }) => !moving.has(id));
  /* Each set of copies has a spot of its own, free of the others and of what stands there. */
  const sets: ArenaPlacement[][] = [];
  for (const by of around(size)) {
    if (sets.length === times) break;
    const to = await beside(first, place(anchor.id) ?? { x: 0.5, y: 0.5 }, by);
    if (!to) continue;
    const copies = (move ? things : unlockedCopies(things)).map((entry) => ({
      ...entry,
      ...(!move && { id: crypto.randomUUID() }),
      position: movedBy(entry.position, first.position, to),
    }));
    if (!isTaken(spots(copies), [...spots(sets.flat()), ...spots(others(arena?.layout ?? []))])) sets.push(copies);
  }
  const made = sets.flat();
  let isFree = made.length > 0;
  const isSent =
    isFree &&
    arena?.edit((now) => {
      /* What was placed in the meantime counts too. */
      const rest = others(now);
      isFree = !isTaken(spots(made), spots(rest)) && rest.length + made.length <= ARENA_MAX;
      if (!isFree) return now;
      /* Only its place: what else changed of a thing in the meantime stays, and one that is gone stays gone. */
      const to = new Map(made.map(({ id, position }) => [id, position]));
      return move
        ? now.map((entry) => ({ ...entry, position: to.get(entry.id) ?? entry.position }))
        : [...now, ...made];
    });
  if (isSent && isFree) {
    const ids = made.map(({ id }) => id);
    sessionStore.getState().setSelection(ids);
    frame?.select(ids);
  }
  if (!isFree || sets.length < times) sayNoRoom(move ? 'it' : undefined);
}

type Change = (ids: readonly string[], next: (entry: ArenaPlacement) => ArenaPlacement) => boolean;

/** The first thing in hand, as the game knows it, and how to put them all down this far from where it stands. */
type Carried = {
  lead?: { id: string; prefab: string; asset?: string };
  land(from: NormalizedPoint, by: PagePoint): Promise<boolean>;
};

/** Takes things in hand: their rings go along, and the first one is seen where it would land. */
export function carry(
  shell: EditorShell,
  ids: readonly string[],
  at: PagePoint,
  { lead, land: landAt }: Carried,
): Held<PagePoint> {
  const { compareRoot } = shell.editor;
  let by: PagePoint = { x: 0, y: 0 };
  const from = lead && (place(lead.id) ?? framePoint(compareRoot, at));
  const inPicture = () => {
    const spot = from && movedPlace(compareRoot, from, by);
    return spot && isInPicture(spot) ? spot : undefined;
  };
  const showing =
    lead &&
    showLanding(shell, lead, () => ({
      by,
      at: inPicture(),
    }));
  const letGo = (end: HeldEnd) => {
    showing?.(end);
    useCanvasView.setState({ held: undefined });
  };
  const land = async () => {
    const spot = lead && (place(lead.id) ?? framePoint(compareRoot, at));
    const before = useCanvasView.getState().places;
    if (!spot || !(await landAt(spot, by))) return false;
    /* Their rings stay where they were let go until the game says where the things are. It may have done so already. */
    const places = new Map(useCanvasView.getState().places);
    for (const id of ids) {
      const old = before.get(id);
      if (old && places.get(id) === old) places.set(id, movedPlace(compareRoot, old, by));
    }
    useCanvasView.setState({ places });
    return true;
  };
  return {
    to(pixels) {
      by = pixels;
      useCanvasView.setState({ held: { ids, ...by } });
    },
    drop: () =>
      void land().then(
        (moved) => letGo(moved ? 'dropped' : 'cancelled'),
        () => letGo('cancelled'),
      ),
    cancel: () => letGo('cancelled'),
  };
}

/** Moves things by steps. The game shows each of them, and the layout is changed once, when they stop. */
function shift({ editor }: EditorShell, ids: readonly string[], change: Change): Held<Position> {
  const { arena, frame } = editor;
  let by: Position = [0, 0, 0];
  const go = (entry: ArenaPlacement) => ({ ...entry, position: shifted(entry.position, by) });
  const show = (layout: readonly ArenaPlacement[]) =>
    void frame?.editorArena?.({
      phase: 'edit',
      layout: layout.map((entry) => (ids.includes(entry.id) ? go(entry) : entry)),
    });
  return {
    to(next) {
      by = next;
      show(arena?.layout ?? []);
    },
    drop: () => void (by.some(Boolean) && change(ids, go)),
    cancel() {
      by = [0, 0, 0];
      show(arena?.layout ?? []);
    },
  };
}

/**
 * The arena's things. The game shows a layout, not a drag, so a held thing's ring goes with the finger and the thing
 * follows when it is let go. The spot is the game's own answer, as when it was placed: the grid is not laid over it.
 */
export function arenaThings(shell: EditorShell): PlacedThings {
  const { editor, snap } = shell;
  const { arena, compareRoot, frame, manifest, session } = editor;
  const layout = arena?.layout ?? [];
  const free = !arena?.playing && !arena?.recoveryRequired && !session.readOnly;
  const placed = (id: string | undefined) => layout.find((entry) => entry.id === id);
  const change = (ids: readonly string[], next: (entry: ArenaPlacement) => ArenaPlacement) =>
    arena?.edit((now) => now.map((entry) => (ids.includes(entry.id) ? next(entry) : entry))) ?? false;
  /** Where the game puts a thing that is moved by some page pixels, if it can stand there. */
  const beside = async (thing: ArenaPlacement, from: NormalizedPoint | undefined, by: PagePoint) => {
    const spot = from && movedPlace(compareRoot, from, by);
    if (!spot || !isInPicture(spot)) return undefined;
    return (await frame?.project(spot.x, spot.y, thing.asset ?? thing.enemy).catch(() => null)) ?? undefined;
  };
  return {
    disabled: !arena?.available || !free,
    error: arena?.error,
    ids: layout.map(({ id }) => id),
    all: (kind) =>
      layout.filter(({ asset, enemy }) => kind === undefined || kind === (asset ?? enemy)).map(({ id }) => id),
    thing(id) {
      const entry = placed(id);
      if (!entry) return undefined;
      const turns = manifest.gizmos?.[entry.enemy]?.includes('rotateYaw') ?? false;
      const { asset, data, enemy, position, rotationY } = entry;
      const flat = manifest.dimension === '2d';
      return {
        ...{ id: entry.id, label: labelOf(shell, entry), moves: free, turns: free && turns },
        ...{ kind: asset ?? enemy, thing: thingOf(entry), data: isRecord(data) ? data : {} },
        chip: chipOf(shell, (item) => asset === undefined && item.id === enemy, { id: asset && enemy }),
        spot: {
          position,
          ground: flat ? [0, 1] : [0, 2],
          raise: flat ? undefined : 1,
          step: snap.enabled ? snap.grid : 1,
        },
        facing: turns ? turned(rotationY, 0, manifest) : undefined,
      };
    },
    marked: (is) => layout.filter((entry) => is(thingOf(entry))).map(({ id }) => id),
    remove: (ids) => void arena?.edit((now) => now.filter(({ id }) => !ids.includes(id))),
    move(ids, at) {
      const [first] = ids.flatMap((id) => placed(id) ?? []);
      return carry(shell, ids, at, {
        lead: first && { id: first.id, prefab: first.asset ?? first.enemy, asset: first.asset },
        async land(from, by) {
          const thing = placed(ids[0]);
          const position = thing && (await beside(thing, from, by));
          if (!position) return false;
          /* The others keep their distances from it. */
          return change(ids, (entry) => ({
            ...entry,
            position: movedBy(entry.position, thing.position, position),
          }));
        },
      });
    },
    turn(id) {
      let clockwise = 0;
      return {
        to: (degrees) => void (clockwise = degrees),
        drop: () =>
          void change([id], (entry) => ({ ...entry, rotationY: turned(entry.rotationY, clockwise, manifest) })),
        cancel: () => {},
      };
    },
    shift: (ids) => shift(shell, ids, change),
    put: (id, to) => void change([id], (entry) => ({ ...entry, position: to(entry.position) })),
    set: (ids, { facing, thing, data }) =>
      void change(ids, (entry) => ({
        ...(thing ? withOwn(entry, thing) : entry),
        ...(facing === undefined ? {} : { rotationY: Number(facing) }),
        ...(data && { data: dataAfter(data, entry.data) }),
      })),
    copy: (ids, { times, near } = {}) =>
      void copyBeside(
        shell,
        ids.flatMap((id) => placed(id) ?? []),
        beside,
        { times, near: placed(near) },
      ),
    moveBeside: (ids, near) =>
      void copyBeside(
        shell,
        ids.flatMap((id) => placed(id) ?? []),
        beside,
        { near: placed(near), move: true },
      ),
  };
}
