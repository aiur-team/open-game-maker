import { cellOf } from '@ogm/contracts/browser';

import { movedPlace } from '../canvas-view';
import { moveAll, parseCell, pieceOf, tileAt, unitOf, type TileRef } from '../map/edit';
import type { OpenPlace } from '../scenes/scene-here';
import type { EditorShell } from '../shell';
import { carry } from './arena-things';
import type { PlacedThings } from './placed-things';
import { sceneChanges, stepsOf, type OpenScene } from './scene-changes';
import { sceneThings } from './scene-things';

/** How the place in the running game is changed: what is selected and in hand shows there. */
export function openHere(
  { editor, gameId, sessionStore }: EditorShell,
  { doc, here, pack, scene }: OpenPlace,
): OpenScene {
  const { frame } = editor;
  const show = (refs: readonly TileRef[]) => {
    const ids = refs.map(unitOf);
    sessionStore.getState().setSelection(ids);
    frame?.select(ids);
  };
  return {
    ...{ gameId, scene, pack, doc, select: show },
    selection: editor.session.selection.flatMap((unit) => pieceOf(doc, unit) ?? []),
    hold: (held) => void frame?.applyHere?.(held?.doc ?? doc, here.key).catch(() => {}),
  };
}

/** The things of the place the player stands in. As in an arena, the game says where they are and where one can go. */
export function hereThings(shell: EditorShell, place: OpenPlace): PlacedThings {
  const { compareRoot, frame } = shell.editor;
  const { doc, here, pack } = place;
  const open = openHere(shell, place);
  const pieces = pack.draw(doc);
  const things = sceneThings(shell, { doc, pack, pieces: () => pieces });
  return {
    ...things,
    ...sceneChanges(open),
    disabled: false,
    error: place.error,
    /* Until the game says what is at a point, the nearest of these is meant: not the ground, unless it is selected. */
    ids: [...new Set([...things.all(), ...open.selection.map(unitOf)])],
    move(units, at) {
      const refs = units.flatMap((unit) => pieceOf(doc, unit) ?? []);
      const [first] = refs;
      const prefab = first && things.thing(units[0])!.kind;
      return carry(shell, units, at, {
        lead: first && { id: unitOf(first), prefab: prefab!, asset: tileAt(doc, first)!.asset },
        async land(from, by) {
          const { x, y } = movedPlace(compareRoot, from, by);
          if (!first || x < 0 || x > 1 || y < 0 || y > 1) return false;
          const point = await frame?.project(x, y, prefab!).catch(() => null);
          if (!point) return false;
          const [to, start] = [cellOf(here.ground, point), parseCell(first.cell)];
          const moved = { x: to.x - start.x, y: to.y - start.y };
          return stepsOf(open).change((now) => moveAll(now, pack.adapter, refs, moved), 'drop');
        },
      });
    },
  };
}
