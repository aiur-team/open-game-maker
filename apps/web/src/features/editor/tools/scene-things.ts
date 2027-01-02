import {
  editorItems,
  editorSubcategories,
  sceneItemAsset,
  thingOf,
  type EditorCategory,
  type SceneDoc,
} from '@ogm/contracts/browser';

import { BOX_PX, isBetween, RING } from '../canvas-view';
import { parseCell, pieceOf, tileAt, unitOf } from '../map/edit';
import { mapPoint, pagePoint, selectPieces, useOpenMap } from '../map/open-map';
import { assetName, cellWidth, drawPiece, type MapPack, type SceneDrawPiece } from '../map/pack';
import { useSceneWork } from '../scenes/scene-work';
import { editorSfx } from '../sfx';
import { useEditorShell, type EditorShell } from '../shell';
import { facingOf, moveOnMap, sceneChanges, type Changed } from './scene-changes';
import { cardLabel, chipOf, isRecord, type CanvasThings, type PlacedThings } from './placed-things';

/**
 * What a box is about: the pieces that stand on the ground, or the ground where nothing stands. The ground is a floor
 * of tiles, blocks without a height, and what a brush paints.
 */
function meant(categories: readonly EditorCategory[], boxed: readonly SceneDrawPiece[]): string[] {
  const brushes = categories.flatMap(editorSubcategories).filter((entry) => entry.kind === 'assets' && entry.brush);
  const painted = editorItems({ subcategories: brushes }).map(({ asset }) => asset);
  const flat = categories
    .flatMap(editorItems)
    .flatMap(({ id, asset, block }) => (asset === undefined && block?.height === 0 ? sceneItemAsset(id) : []));
  const raised = boxed.filter(({ asset, floor }) => !floor && !flat.includes(asset));
  const standing = raised.filter(({ asset }) => !painted.includes(asset));
  return (standing.length ? standing : raised.length ? raised : boxed).map(({ unit }) => unit);
}

/** What a piece is one of: the card it was placed from, or its picture. */
const kindOf = ({ asset, props }: NonNullable<ReturnType<typeof tileAt>>) =>
  typeof props?.item === 'string' ? props.item : asset;

/** The pieces of a scene as things, by their scene units. */
export function sceneThings(
  shell: EditorShell,
  { doc, pack, pieces }: { doc: SceneDoc; pack: MapPack; pieces(): readonly SceneDrawPiece[] },
): Pick<PlacedThings, 'all' | 'thing' | 'marked'> {
  const { categories } = shell;
  return {
    all(kind) {
      if (kind === undefined) return meant(categories, pieces());
      return pieces()
        .map(({ unit }) => unit)
        .filter((unit) => kindOf(tileAt(doc, pieceOf(doc, unit)!)!) === kind);
    },
    thing(unit) {
      const ref = pieceOf(doc, unit);
      const piece = ref && tileAt(doc, ref);
      if (!unit || !piece) return undefined;
      const { asset, props = {} } = piece;
      const { item } = props;
      const own = typeof item === 'string' ? cardLabel(shell, item) : undefined;
      const card = categories.flatMap(editorItems).find((entry) => entry.asset === asset);
      const { ways, now = '' } = facingOf(pack, doc, unit);
      const { x, y } = parseCell(ref.cell);
      return {
        ...{ id: unit, label: own ?? card?.label ?? assetName(asset), asset, moves: true, turns: ways.length > 1 },
        ...{ kind: kindOf(piece), thing: thingOf(piece) },
        chip: chipOf(shell, (entry) => (own === undefined ? entry.asset === asset : entry.id === item)),
        data: isRecord(props.data) ? props.data : {},
        spot: { position: [x, y, 0], ground: [0, 1], step: 1 },
        facing: ways.length > 1 ? { ways, now } : undefined,
      };
    },
    marked: (is) => pieces().flatMap(({ unit }) => (is(thingOf(tileAt(doc, pieceOf(doc, unit)!)!)) ? unit : [])),
  };
}

/**
 * The pieces of the open map scene, by their scene units. The map knows them itself: it draws what is in hand where it
 * would be, and marks the selected ones. A piece that cannot go somewhere stays where it last could.
 */
export function useScenePieces(): CanvasThings | undefined {
  const shell = useEditorShell();
  const { categories, editor, gameId, scene = '', size } = shell;
  const { drawing } = useSceneWork(gameId, scene);
  const { held, map, selection } = useOpenMap();
  if (!drawing || !map) return undefined;
  const doc = drawing.history.present;
  const refsOf = (units: readonly string[]) => units.flatMap((unit) => pieceOf(doc, unit) ?? []);
  const open = {
    ...{ gameId, scene, pack: map.pack, doc, selection, select: selectPieces },
    hold: (held?: Changed) => useOpenMap.setState({ held }),
  };
  return {
    disabled: false,
    ids: [],
    selection: selection.map(unitOf),
    readOnly: false,
    select(units) {
      selectPieces(refsOf(units));
      if (units.length) editorSfx('pickup');
    },
    ...sceneThings(shell, { doc, pack: map.pack, pieces: () => map.drawn().pieces }),
    ...sceneChanges(open),
    move: (units) => moveOnMap(open, map.view, units),
    map: {
      at(point) {
        const ref = map.drawn().pick(mapPoint(map.canvas, map.view, point));
        return ref && unitOf(ref);
      },
      between(from, to) {
        const boxed = map.drawn().pieces.filter(({ center }) => isBetween(pagePoint(map, center), from, to));
        return meant(categories, boxed);
      },
      middle(unit) {
        const piece = map.drawn().pieces.find((drawn) => drawn.unit === unit);
        return piece && pagePoint(map, piece.center);
      },
      pan: ({ x, y }) => map.see({ ...map.view, x: map.view.x + x, y: map.view.y + y }),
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
