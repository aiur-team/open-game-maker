import { useMemo } from 'react';

import { sceneItemAsset, type SceneDoc } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import { put, record, type Cell } from '../map/edit';
import { mapPoint, pagePoint, selectPieces, useOpenMap } from '../map/open-map';
import { canDraw, cellCorners } from '../map/pack';
import { sceneWork, setSceneDrawing, useSceneWork } from '../scenes/scene-work';
import { editorSfx } from '../sfx';
import { useEditorShell } from '../shell';
import type { Drag } from '../tools/press';
import type { PlaceCard } from './cards';
import { usePlacing, type CardCanvas } from './placing';

/** The cells on the line from one to another, with both. */
function line(from: Cell, to: Cell): Cell[] {
  const [across, down] = [to.x - from.x, to.y - from.y];
  const steps = Math.max(Math.abs(across), Math.abs(down), 1);
  return Array.from({ length: steps + 1 }, (_, step) => ({
    x: Math.round(from.x + (across * step) / steps),
    y: Math.round(from.y + (down * step) / steps),
  }));
}

/** The open map scene. A card is a piece on one of its cells, and the scene keeps the asset it looks like. */
export function useSceneCanvas(): CardCanvas {
  const { gameId, playing, scene = '' } = useEditorShell();
  const doc = useSceneWork(gameId, scene).drawing?.history.present;
  const map = useOpenMap((open) => open.map);
  const brush = usePlacing((placing) => placing.brush);
  const contents = useMemo(() => ({ doc, map }), [doc, map]);

  /** The scene and its map as they are now: a stroke draws faster than the page does. */
  const now = () => {
    const { drawing } = sceneWork(gameId, scene);
    const { map } = useOpenMap.getState();
    return drawing && map && { drawing, doc: drawing.history.present, map };
  };
  /** The cell under a page point, where nothing lies over the map. */
  const cellAt = (point: PagePoint) => {
    const open = now();
    if (!open || document.elementFromPoint(point.x, point.y) !== open.map.canvas) return undefined;
    return open.map.pack.cellAt(open.doc, mapPoint(open.map.canvas, open.map.view, point));
  };
  /** The scene with a card on a cell. */
  const withCard = ({ art: look, asset, item }: PlaceCard, cell: Cell) => {
    const open = now();
    /* One whose asset is gone is not one without an asset. */
    const art = look ?? (asset === undefined ? sceneItemAsset(item.id) : undefined);
    if (!open || art === undefined || !canDraw(open.map.pack, open.drawing.sprites, art)) return undefined;
    const next = put(open.doc, open.map.pack, cell, art, asset === undefined ? item.id : undefined);
    return next && { ...open, next, changes: next.doc !== open.doc };
  };

  const paint =
    (card: PlaceCard) =>
    (from: PagePoint): Drag => {
      const before = now()?.drawing.history;
      let painted: SceneDoc | undefined;
      let last: Cell | undefined;
      const move = (point: PagePoint) => {
        const to = cellAt(point);
        for (const cell of to ? line(last ?? to, to) : []) {
          const drawn = withCard(card, cell);
          if (!drawn?.changes) continue;
          const { drawing, next } = drawn;
          const { history } = drawing;
          /* A stroke is one step. */
          const step = history.present === painted ? { ...history, present: next.doc } : record(history, next.doc);
          setSceneDrawing(gameId, scene, { ...drawing, history: step });
          painted = next.doc;
        }
        last = to;
      };
      move(from);
      return {
        move,
        end(point) {
          move(point);
          if (painted) editorSfx('drop');
        },
        cancel() {
          const open = now();
          if (before && open?.doc === painted) setSceneDrawing(gameId, scene, { ...open!.drawing, history: before });
        },
      };
    };
  const brushFor = (card: PlaceCard) => (brush && card.chip.brush ? paint(card) : undefined);

  return {
    ready: doc !== undefined && map !== undefined && !playing,
    contents,
    async look(card, point) {
      const cell = cellAt(point);
      const open = now();
      if (!cell || !open) return {};
      const corners = cellCorners(open.map.pack, open.doc, cell).map((corner) => pagePoint(open.map, corner));
      const drawn = withCard(card, cell);
      /* The brush can go over what it painted. */
      if (!drawn || !(drawn.changes || brushFor(card))) return { cell: corners };
      return {
        cell: corners,
        async place() {
          const drawn = withCard(card, cell);
          if (!drawn) return undefined;
          const { drawing, next } = drawn;
          setSceneDrawing(gameId, scene, { ...drawing, history: record(drawing.history, next.doc) });
          editorSfx('drop');
          return () => selectPieces([next.ref]);
        },
      };
    },
    brush: brushFor,
  };
}
