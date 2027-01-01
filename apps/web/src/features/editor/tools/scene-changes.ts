import { type SceneDoc } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import {
  duplicate,
  erase,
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
import { selectPieces, useOpenMap, type MapOnPage } from '../map/open-map';
import { drawPiece, FACING_ORDER } from '../map/pack';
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
type Changed = { doc: SceneDoc; refs: readonly TileRef[] };

/** The ways to change a scene, each as one step on it as it is by then. */
function stepsOf(gameId: string, scene: string) {
  const change = (make: (now: SceneDoc) => Changed | undefined, sound: Parameters<typeof editorSfx>[0]) => {
    const { drawing } = sceneWork(gameId, scene);
    const next = drawing && make(drawing.history.present);
    if (!next || next.doc === drawing.history.present) return;
    setSceneDrawing(gameId, scene, { ...drawing, history: record(drawing.history, next.doc) });
    selectPieces(next.refs);
    editorSfx(sound);
  };
  /** One that is in the creator's hand first. */
  const hold = <By>(make: (now: SceneDoc, by: By) => Changed | undefined, sound: Parameters<typeof change>[1]) => {
    let last: { by: By } | undefined;
    const letGo = () => useOpenMap.setState({ held: undefined });
    return {
      to(by) {
        const now = sceneWork(gameId, scene).drawing?.history.present;
        const next = now && make(now, by);
        if (!next) return;
        last = { by };
        useOpenMap.setState({ held: next });
      },
      drop() {
        letGo();
        if (last) change((now) => make(now, last!.by), sound);
      },
      cancel: letGo,
    } satisfies Held<By>;
  };
  return { change, hold };
}

/** The ways a piece can look, one quarter turn after the other, and the one it does. */
export function facingOf({ pack }: MapOnPage, doc: SceneDoc, unit: string): { ways: readonly string[]; now?: string } {
  const ref = pieceOf(doc, unit);
  if (!ref) return { ways: [] };
  const ways = ref.objectId === undefined ? pack.adapter.facings(tileAt(doc, ref)!.asset) : FACING_ORDER;
  return { ways, now: drawPiece(pack, doc, ref)?.facing };
}

type OpenScene = {
  gameId: string;
  scene: string;
  map: MapOnPage;
  doc: SceneDoc;
  selection: readonly TileRef[];
};

/** What the tools and the properties do to the pieces of the open scene. */
export function sceneChanges({
  gameId,
  scene,
  map,
  doc,
  selection,
}: OpenScene): Pick<PlacedThings, 'remove' | 'move' | 'shift' | 'turn' | 'put' | 'set' | 'copy'> {
  const { adapter } = map.pack;
  const { change, hold } = stepsOf(gameId, scene);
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
    move(units) {
      const refs = refsOf(units);
      const from = parseCell(refs[0]?.cell ?? '0,0');
      const { x, y } = map.pack.cellCenter(doc, from);
      return hold((now, by: PagePoint) => {
        const to = map.pack.cellAt(now, { x: x + by.x / map.view.scale, y: y + by.y / map.view.scale });
        return to && moveAll(now, adapter, refs, { x: to.x - from.x, y: to.y - from.y });
      }, 'drop');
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
            const { ways, now: old = '' } = facingOf(map, doc, units[index]!);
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
  };
}
