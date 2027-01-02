import { cellOf, isSceneItemAsset, type Vec3 } from '@ogm/contracts/browser';

import { framePoint } from '../canvas-view';
import { put } from '../map/edit';
import { canDraw } from '../map/pack';
import type { OpenPlace } from '../scenes/scene-here';
import type { EditorShell } from '../shell';
import { openHere } from '../tools/here-things';
import { stepsOf } from '../tools/scene-changes';
import { sceneAsset, type PlaceCard } from './cards';
import type { CardCanvas, Spot } from './placing';

/** The place the player stands in. The running game says which point of it a card is over. */
export function hereCanvas(shell: EditorShell, place?: { open?: OpenPlace; error?: string }): CardCanvas {
  const { editor, playing } = shell;
  const { compareRoot, frame, session } = editor;
  const open = place?.open;
  const prefabOf = (card: PlaceCard) => card.asset ?? card.item.id;
  const spot = (card: PlaceCard, point: Vec3): Spot => {
    const { asset, item } = card;
    const art = sceneAsset(card);
    if (!open || art === undefined || (isSceneItemAsset(art) && !canDraw(open.pack, {}, art))) return {};
    const cell = cellOf(open.here.ground, point);
    const withCard = (doc: OpenPlace['doc']) => {
      const next = put(doc, open.pack, cell, art, asset === undefined ? item.id : undefined);
      return next && { doc: next.doc, refs: [next.ref] };
    };
    const next = withCard(open.doc);
    if (!next || next.doc === open.doc) return {};
    return {
      place: async () => {
        const { select, ...scene } = openHere(shell, open);
        let placed: Parameters<typeof select>[0] = [];
        const steps = stepsOf({ ...scene, select: (refs) => void (placed = refs) });
        return steps.change(withCard, 'drop') ? () => select(placed) : undefined;
      },
    };
  };
  return {
    ready: open !== undefined && !playing && !session.readOnly,
    error: place?.error,
    contents: open?.doc,
    draws: frame?.drawsHeld?.() ?? false,
    hold(card, point, hold) {
      const at = framePoint(compareRoot, point);
      const asked =
        at && frame?.holdThing?.({ hold, prefab: prefabOf(card), asset: card.art ?? card.asset, ...at, check: true });
      return asked?.then(({ drawn, ok, position }) => ({ drawn, ...(ok && position ? spot(card, position) : {}) }));
    },
    async look(card, point) {
      const at = framePoint(compareRoot, point);
      const position = at && (await frame?.project(at.x, at.y, prefabOf(card)).catch(() => null));
      return position ? spot(card, position) : {};
    },
  };
}
