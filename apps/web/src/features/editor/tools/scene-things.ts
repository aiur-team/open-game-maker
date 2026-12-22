import { editorItems, editorSubcategories, type EditorCategory, type SceneDoc } from '@ogm/contracts/browser';

import { BOX_PX, isBetween, RING, type PagePoint } from '../canvas-view';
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
  type TileRef,
} from '../map/edit';
import { mapPoint, pagePoint, selectPieces, useOpenMap } from '../map/open-map';
import { assetName, cellWidth, drawPiece, FACING_ORDER, type SceneDrawPiece } from '../map/pack';
import { sceneWork, setSceneDrawing, useSceneWork } from '../scenes/scene-work';
import { editorSfx } from '../sfx';
import { useEditorShell } from '../shell';
import type { CanvasThings, Held } from './placed-things';

/** The scene after a change, and the pieces that were changed. */
type Changed = { doc: SceneDoc; refs: readonly TileRef[] };

/** The pieces of a map scene, and what their properties change besides. */
export type ScenePieces = CanvasThings & {
  /** The ways a piece can look, one quarter turn after the other, and the one it does. */
  facing(unit: string): { ways: readonly string[]; now?: string };
  face(unit: string, way: string): void;
  copy(unit: string): void;
};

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

/**
 * What a box is about: the pieces that stand on the ground, or the ground where nothing stands. The ground is a floor
 * of tiles, and what a brush paints.
 */
function meant(categories: readonly EditorCategory[], boxed: readonly SceneDrawPiece[]): string[] {
  const brushes = categories.flatMap(editorSubcategories).filter((entry) => entry.kind === 'assets' && entry.brush);
  const painted = editorItems({ subcategories: brushes }).map(({ asset }) => asset);
  const raised = boxed.filter(({ floor }) => !floor);
  const standing = raised.filter(({ asset }) => !painted.includes(asset));
  return (standing.length ? standing : raised.length ? raised : boxed).map(({ unit }) => unit);
}

/**
 * The pieces of the open map scene, by their scene units. The map knows them itself: it draws what is in hand where it
 * would be, and marks the selected ones. A piece that cannot go somewhere stays where it last could.
 */
export function useScenePieces(): ScenePieces | undefined {
  const { categories, editor, gameId, scene = '', size } = useEditorShell();
  const { drawing } = useSceneWork(gameId, scene);
  const { held, map, selection } = useOpenMap();
  if (!drawing || !map) return undefined;
  const doc = drawing.history.present;
  const { adapter } = map.pack;
  const refsOf = (units: readonly string[]) => units.flatMap((unit) => pieceOf(doc, unit) ?? []);
  const facing: ScenePieces['facing'] = (unit) => {
    const ref = pieceOf(doc, unit);
    if (!ref) return { ways: [] };
    const ways = ref.objectId === undefined ? adapter.facings(tileAt(doc, ref)!.asset) : FACING_ORDER;
    return { ways, now: drawPiece(map.pack, doc, ref)?.facing };
  };

  const { change, hold } = stepsOf(gameId, scene);
  const turned = (unit: string) => {
    const refs = refsOf([unit]);
    return (now: SceneDoc, clockwise: number): Changed => ({
      doc: refs.reduce((doc, ref) => turnBy(doc, adapter, ref, clockwise), now),
      refs,
    });
  };

  return {
    ids: [],
    selection: selection.map(unitOf),
    readOnly: false,
    select(units) {
      selectPieces(refsOf(units));
      if (units.length) editorSfx('pickup');
    },
    thing(unit) {
      const ref = pieceOf(doc, unit);
      const asset = ref && tileAt(doc, ref)?.asset;
      if (!unit || !asset) return undefined;
      const card = categories.flatMap(editorItems).find((item) => item.asset === asset);
      const label = card?.label ?? assetName(asset);
      return { id: unit, label, asset, moves: true, turns: facing(unit).ways.length > 1 };
    },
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
    turn: (unit) => hold(turned(unit), 'setting'),
    facing,
    face(unit, way) {
      const { ways, now = '' } = facing(unit);
      change((scene) => turned(unit)(scene, (ways.indexOf(now) - ways.indexOf(way)) * 90), 'setting');
    },
    copy(unit) {
      const [ref] = refsOf([unit]);
      change((now) => {
        const copied = ref && duplicate(now, adapter, ref);
        return copied?.ref && { doc: copied.doc, refs: [copied.ref] };
      }, 'drop');
    },
    map: {
      at(point) {
        const ref = map.drawn().pick(mapPoint(map.canvas, map.view, point));
        return ref && unitOf(ref);
      },
      between(from, to) {
        const { pieces } = map.drawn();
        return meant(
          categories,
          pieces.filter(({ center }) => isBetween(pagePoint(map, center), from, to)),
        );
      },
      box(unit) {
        const shown = held?.doc ?? doc;
        /* One in hand is the selected one, and it may have another unit where it is now. */
        const ref = held?.refs[0] ?? pieceOf(doc, unit);
        const stage = editor.compareRoot;
        if (!ref || !stage) return undefined;
        const cell = parseCell(ref.cell);
        const { center } = drawPiece(map.pack, shown, ref) ?? { center: map.pack.cellCenter(shown, cell) };
        const { x, y } = pagePoint(map, center);
        const { left, top } = stage.getBoundingClientRect();
        const px = Math.max(BOX_PX[size], cellWidth(map.pack, shown) * map.view.scale);
        return {
          left: x - left - stage.clientLeft - px / 2,
          top: y - top - stage.clientTop - px * RING,
          width: px,
          height: px,
        };
      },
    },
  };
}
