import { placementPose, projectedPose } from '../canvas';
import { framePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { createEntityIntent, placedEntity } from '../transactions';
import type { CardCanvas } from './placing';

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
  return {
    ready: arena.available && !arena.playing && !arena.recoveryRequired && !session.readOnly,
    error: arena.error,
    contents: arena.layout,
    async look(card, point) {
      const at = framePoint(compareRoot, point);
      const position = at && (await frame?.project(at.x, at.y, card.asset ?? card.item.id).catch(() => null));
      if (!at || !position) return {};
      return {
        async place() {
          const id = await arena.place(at);
          return id === undefined ? undefined : selects(shell, id);
        },
      };
    },
  };
}

/** The level the game is showing. What a card adds to it is saved with the game's design. */
export function levelCanvas(shell: EditorShell): CardCanvas {
  const { editor, playing, sessionStore, snap } = shell;
  const { compareRoot, frame, manifest, placementDisabledReason, session } = editor;
  const projects = manifest.capabilities?.includes('editor.project');
  return {
    ready: frame !== undefined && !playing && !session.readOnly && !placementDisabledReason,
    contents: session.doc.entities,
    async look(card, point) {
      const at = framePoint(compareRoot, point);
      if (!at || !frame) return {};
      const prefab = card.asset === undefined ? card.item.id : `scenery:${card.asset}`;
      const position = projects && (await frame.project(at.x, at.y, prefab).catch(() => null));
      const pose = projects ? position && projectedPose(position, snap) : placementPose(at, manifest, snap);
      if (!pose || !(await frame.validatePlacement(prefab, pose)).ok) return {};
      return {
        async place() {
          const { doc, readOnly, submit } = sessionStore.getState();
          if (readOnly) return undefined;
          const entity = placedEntity(manifest, prefab, pose);
          void submit(createEntityIntent(doc, entity, `Placed ${prefab}`));
          return selects(shell, entity.id);
        },
      };
    },
  };
}
