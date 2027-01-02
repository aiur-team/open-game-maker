import { type SceneDoc } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import {
  duplicate,
  erase,
  move,
  moveAll,
  parseCell,
  pieceOf,
  record,
  tileAt,
  turnBy,
  unitOf,
  withPiece,
  type TileRef,
} from '../map/edit';
import type { MapOnPage } from '../map/open-map';
import { drawPiece, FACING_ORDER, type MapPack } from '../map/pack';
import { sceneWork, setSceneDrawing } from '../scenes/scene-work';
import { editorSfx } from '../sfx';
import {
  dataAfter,
  sayNoRoom,
  unlockedCopies,
  withOwn,
  type Held,
  type PlacedThings,
  type Position,
} from './placed-things';

/** The scene after a change, and the pieces that were changed. */
export type Changed = { doc: SceneDoc; refs: readonly TileRef[] };

/** Where a scene is changed: the open map, or the running game. */
type Shown = {
  gameId: string;
  scene: string;
  select(refs: readonly TileRef[]): void;
  /** Shows a change that is still in the creator's hand, or nothing in it any more. */
  hold(held?: Changed): void;
};

/** The ways to change a scene, each as one step on it as it is by then. */
export function stepsOf({ gameId, scene, select, hold: show }: Shown) {
  const change = (make: (now: SceneDoc) => Changed | undefined, sound: Parameters<typeof editorSfx>[0]) => {
    const { drawing } = sceneWork(gameId, scene);
    const next = drawing && make(drawing.history.present);
    if (!next || next.doc === drawing.history.present) return false;
    setSceneDrawing(gameId, scene, { ...drawing, history: record(drawing.history, next.doc) });
    select(next.refs);
    editorSfx(sound);
    return true;
  };
  /** One that is in the creator's hand first. */
  const hold = <By>(make: (now: SceneDoc, by: By) => Changed | undefined, sound: Parameters<typeof change>[1]) => {
    let last: { by: By } | undefined;
    return {
      to(by) {
        const now = sceneWork(gameId, scene).drawing?.history.present;
        const next = now && make(now, by);
        if (!next) return;
        last = { by };
        show(next);
      },
      drop() {
        show();
        if (last) change((now) => make(now, last!.by), sound);
      },
      cancel: () => show(),
    } satisfies Held<By>;
  };
  return { change, hold };
}

/** The ways a piece can look, one quarter turn after the other, and the one it does. */
export function facingOf(pack: MapPack, doc: SceneDoc, unit: string): { ways: readonly string[]; now?: string } {
  const ref = pieceOf(doc, unit);
  if (!ref || pack.isFixed) return { ways: [] };
  const ways = ref.objectId === undefined ? pack.adapter.facings(tileAt(doc, ref)!.asset) : FACING_ORDER;
  return { ways, now: drawPiece(pack, doc, ref)?.facing };
}

export type OpenScene = Shown & {
  pack: MapPack;
  doc: SceneDoc;
  selection: readonly TileRef[];
};

/** Moves pieces of the open map by page pixels. */
export function moveOnMap(open: OpenScene, view: MapOnPage['view'], units: readonly string[]): Held<PagePoint> {
  const { doc, pack } = open;
  const refs = units.flatMap((unit) => pieceOf(doc, unit) ?? []);
  const from = parseCell(refs[0]?.cell ?? '0,0');
  const { x, y } = pack.cellCenter(doc, from);
  return stepsOf(open).hold((now, by: PagePoint) => {
    const to = pack.cellAt(now, { x: x + by.x / view.scale, y: y + by.y / view.scale });
    return to && moveAll(now, pack.adapter, refs, { x: to.x - from.x, y: to.y - from.y });
  }, 'drop');
}

/** What the tools and the properties do to the pieces of a scene, wherever it is shown. */
export function sceneChanges(
  open: OpenScene,
): Pick<PlacedThings, 'remove' | 'shift' | 'turn' | 'put' | 'set' | 'copy' | 'moveBeside'> {
  const { doc, pack, selection } = open;
  const { adapter } = pack;
  const { change, hold } = stepsOf(open);
  const refsOf = (units: readonly string[]) => units.flatMap((unit) => pieceOf(doc, unit) ?? []);
  const turned = (unit: string) => {
    const refs = refsOf([unit]);
    return (now: SceneDoc, clockwise: number): Changed => ({
      doc: refs.reduce((doc, ref) => turnBy(doc, adapter, ref, clockwise), now),
      refs,
    });
  };
  return {
    remove(units) {
      change((now) => {
        const next = refsOf(units).reduce((doc, ref) => erase(doc, adapter, ref), now);
        return { doc: next, refs: selection.filter((ref) => !units.includes(unitOf(ref))) };
      }, 'delete');
    },
    shift(units) {
      const refs = refsOf(units);
      return hold((now, [x, y]: Position) => moveAll(now, adapter, refs, { x, y }), 'drop');
    },
    turn: (unit) => hold(turned(unit), 'setting'),
    put(unit, to) {
      const { x, y } = parseCell(refsOf([unit])[0]?.cell ?? '0,0');
      const [across, down] = to([x, y, 0]);
      const by = { x: Math.round(across - x), y: Math.round(down - y) };
      change((now) => moveAll(now, adapter, refsOf([unit]), by), 'drop');
    },
    set(units, { facing: way, thing, data }) {
      const refs = refsOf(units);
      change((now) => {
        let next = now;
        for (const [index, ref] of refs.entries()) {
          if (way !== undefined) {
            const { ways, now: old = '' } = facingOf(pack, doc, units[index]!);
            next = turnBy(next, adapter, ref, (ways.indexOf(old) - ways.indexOf(String(way))) * 90);
          }
          if (thing) next = withPiece(next, ref, (piece) => withOwn(piece, thing));
          if (data)
            next = withPiece(next, ref, (piece) => ({
              ...piece,
              props: { ...piece.props, data: dataAfter(data, piece.props?.data) },
            }));
        }
        return { doc: next, refs: selection };
      }, 'setting');
    },
    copy(units, { times = 1, near } = {}) {
      const refs: TileRef[] = [];
      const [beside] = near === undefined ? [] : refsOf([near]);
      change((now) => {
        let next = now;
        for (let time = 0; time < times; time++)
          for (const ref of refsOf(units)) {
            const copied = duplicate(next, adapter, ref, beside);
            if (!copied.ref) return undefined;
            next = copied.doc;
            refs.push(copied.ref);
          }
        const free = unlockedCopies(refs.map((ref) => tileAt(next, ref)!));
        for (const [index, ref] of refs.entries()) next = withPiece(next, ref, () => free[index] as never);
        return { doc: next, refs };
      }, 'drop');
      if (refs.length < units.length * times) sayNoRoom();
    },
    async moveBeside(units, near) {
      const [beside] = refsOf([near]);
      const isMoved =
        beside !== undefined &&
        change((now) => {
          const refs: TileRef[] = [];
          let next = now;
          for (const ref of refsOf(units)) {
            /* The cell a copy would get is the nearest free one. */
            const cell = duplicate(next, adapter, ref, beside).ref?.cell;
            const moved = cell === undefined ? next : move(next, adapter, ref, parseCell(cell));
            if (moved === next) return undefined;
            next = moved;
            refs.push({ ...ref, cell: cell! });
          }
          return { doc: next, refs };
        }, 'drop');
      if (!isMoved) sayNoRoom('it');
      return isMoved;
    },
  };
}
