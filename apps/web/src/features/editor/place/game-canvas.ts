import type { Pose } from '@ogm/contracts/browser';

import { placementPose, projectedPose, type NormalizedPoint } from '../canvas';
import { framePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { createEntityIntent, placedEntity } from '../transactions';
import type { PlaceCard } from './cards';
import type { CardCanvas, Spot } from './placing';

/** Selects a new thing, here and in the running game. */
const selects =
  ({ editor, sessionStore }: EditorShell, id: string) =>
  () => {
    sessionStore.getState().setSelection([id]);
    editor.frame?.select([id]);
  };

/** The open arena. The running game says where a thing can stand in it. */
export function arenaCanvas(shell: EditorShell): CardCanvas | undefined {
  const { arena, compareRoot, frame, session } = shell.editor;
  if (!arena) return undefined;
  const spot = (at: NormalizedPoint): Spot => ({
    async place() {
      const id = await arena.place(at);
      return id === undefined ? undefined : selects(shell, id);
    },
  });
  const prefabOf = (card: PlaceCard) => card.asset ?? card.item.id;
  return {
    ready: arena.available && !arena.playing && !arena.recoveryRequired && !session.readOnly,
    error: arena.error,
    contents: arena.layout,
    draws: frame?.drawsHeld?.() ?? false,
    hold(card, point, hold) {
      const at = framePoint(compareRoot, point);
      const asked = at && frame?.holdThing?.({ hold, prefab: prefabOf(card), asset: card.asset, ...at });
      return asked?.then(({ drawn, ok }) => ({ drawn, ...(ok ? spot(at!) : {}) }));
    },
    async look(card, point) {
      const at = framePoint(compareRoot, point);
      const position = at && (await frame?.project(at.x, at.y, prefabOf(card)).catch(() => null));
      return at && position ? spot(at) : {};
    },
  };
}

/** The level the game is showing. What a card adds to it is saved with the game's design. */
export function levelCanvas(shell: EditorShell): CardCanvas {
  const { editor, playing, sessionStore, snap } = shell;
  const { compareRoot, frame, manifest, placementDisabledReason, session } = editor;
  const projects = manifest.capabilities?.includes('editor.project');
  const prefabOf = (card: PlaceCard) => (card.asset === undefined ? card.item.id : `scenery:${card.asset}`);
  const spot = (prefab: string, pose: Pose): Spot => ({
    async place() {
      const { doc, readOnly, submit } = sessionStore.getState();
      if (readOnly) return undefined;
      const entity = placedEntity(manifest, prefab, pose);
      void submit(createEntityIntent(doc, entity, `Placed ${prefab}`));
      return selects(shell, entity.id);
    },
  });
  return {
    ready: frame !== undefined && !playing && !session.readOnly && !placementDisabledReason,
    contents: session.doc.entities,
    /* Only a game with its own floor can stand a thing on it. */
    draws: projects && (frame?.drawsHeld?.() ?? false),
    hold(card, point, hold) {
      const at = framePoint(compareRoot, point);
      const prefab = prefabOf(card);
      const grid = snap.enabled ? snap.grid : undefined;
      const asked =
        projects &&
        at &&
        frame?.holdThing?.({ hold, prefab, asset: card.asset, ...at, check: true, ...(grid ? { grid } : {}) });
      return asked
        ? asked.then(({ drawn, ok, position }) => ({
            drawn,
            ...(ok && position ? spot(prefab, { position }) : {}),
          }))
        : undefined;
    },
    async look(card, point) {
      const at = framePoint(compareRoot, point);
      if (!at || !frame) return {};
      const prefab = prefabOf(card);
      const position = projects && (await frame.project(at.x, at.y, prefab).catch(() => null));
      const pose = projects ? position && projectedPose(position, snap) : placementPose(at, manifest, snap);
      if (!pose || !(await frame.validatePlacement(prefab, pose)).ok) return {};
      return spot(prefab, pose);
    },
  };
}
