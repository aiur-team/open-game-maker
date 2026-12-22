import { editorItems, type SceneDoc } from '@ogm/contracts/browser';

import { BOX_PX, isBetween, RING, type PagePoint } from '../canvas-view';
import { erase, moveAll, parseCell, pieceOf, record, tileAt, turnBy, unitOf, type TileRef } from '../map/edit';
import { mapPoint, pagePoint, selectPieces, useOpenMap } from '../map/open-map';
import { assetName, cellCorners } from '../map/pack';
import { sceneWork, setSceneDrawing, useSceneWork } from '../scenes/scene-work';
import { editorSfx } from '../sfx';
import { useEditorShell } from '../shell';
import type { CanvasThings, Held } from './placed-things';

/** The scene after a change, and the pieces that were changed. */
type Changed = { doc: SceneDoc; refs: readonly TileRef[] };

/**
 * The pieces of the open map scene, by their scene units. The map knows them itself: it draws what is in hand where it
 * would be, and marks the selected ones. A piece that cannot go somewhere stays where it last could.
 */
export function useScenePieces(): CanvasThings | undefined {
  const { categories, editor, gameId, scene = '', size } = useEditorShell();
  const { drawing } = useSceneWork(gameId, scene);
  const { held, map, selection } = useOpenMap();
  if (!drawing || !map) return undefined;
  const doc = drawing.history.present;
  const { adapter } = map.pack;
  const refsOf = (units: readonly string[]) => units.flatMap((unit) => pieceOf(doc, unit) ?? []);

  /** Changes the scene as it is now, in one step. */
  const change = (make: (now: SceneDoc) => Changed | undefined, sound: Parameters<typeof editorSfx>[0]) => {
    const { drawing } = sceneWork(gameId, scene);
    const next = drawing && make(drawing.history.present);
    if (!next || next.doc === drawing.history.present) return;
    setSceneDrawing(gameId, scene, { ...drawing, history: record(drawing.history, next.doc) });
    selectPieces(next.refs);
    editorSfx(sound);
  };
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
      const turns = ref.objectId !== undefined || adapter.facings(asset).length > 1;
      return { id: unit, label: card?.label ?? assetName(asset), asset, moves: true, turns };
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
    turn(unit) {
      const refs = refsOf([unit]);
      return hold(
        (now, clockwise: number) => ({
          doc: refs.reduce((doc, ref) => turnBy(doc, adapter, ref, clockwise), now),
          refs,
        }),
        'setting',
      );
    },
    map: {
      at(point) {
        const ref = map.drawn().pick(mapPoint(map.canvas, map.view, point));
        return ref && unitOf(ref);
      },
      between: (from, to) =>
        map
          .drawn()
          .pieces.filter(({ center }) => isBetween(pagePoint(map, center), from, to))
          .map(({ unit }) => unit),
      box(unit) {
        const shown = held?.doc ?? doc;
        /* One in hand is the selected one, and it may have another unit where it is now. */
        const ref = held?.refs[0] ?? pieceOf(doc, unit);
        const stage = editor.compareRoot;
        if (!ref || !stage) return undefined;
        const cell = parseCell(ref.cell);
        const piece = map.pack.draw(shown).find((drawn) => drawn.unit === unitOf(ref));
        const { x, y } = pagePoint(map, piece?.center ?? map.pack.cellCenter(shown, cell));
        const { left, top } = stage.getBoundingClientRect();
        const across = cellCorners(map.pack, shown, cell).map((corner) => corner.x * map.view.scale);
        const px = Math.max(BOX_PX[size], Math.max(...across) - Math.min(...across));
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
