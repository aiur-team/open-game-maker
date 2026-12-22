import type { DesignDoc, Entity, Pose } from '@ogm/contracts/browser';

import { entityPose, movePose, projectedPose, type NormalizedPoint } from '../canvas';
import { framePoint, movedPlace, useCanvasView, type PagePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { deleteEntityIntent, updateEntityPoseIntent, type EditorIntent } from '../transactions';
import { turned, type Held, type PlacedThings } from './placed-things';

/** The bridge takes 120 messages a second, and a drag asks for each spot before it shows it. */
const SHOW_MS = 33;
/** The most things a game follows at once. */
const FOLLOWED = 500;

/** One change after the other, each made to the design the last one left. */
function chain(doc: DesignDoc, ids: readonly string[], change: (doc: DesignDoc, id: string) => EditorIntent) {
  const intents: EditorIntent[] = [];
  for (const id of ids) {
    const now = intents.at(-1)?.doc ?? doc;
    if (now.entities[id]) intents.push(change(now, id));
  }
  return intents;
}

/**
 * Shows a change in the running game while it is in hand, one at a time and always the newest, and saves the last one
 * as one step. `make` gives nothing where the game refuses it, and the one before stays.
 */
function shownInGame<Change>(
  { editor, sessionStore }: EditorShell,
  label: string,
  make: (change: Change) => Promise<EditorIntent[] | undefined>,
): Held<Change> {
  let next: Change | undefined;
  let shown: EditorIntent[] = [];
  let dropped = false;
  let cancelled = false;
  let showing: Promise<void> | undefined;
  const show = (intents: readonly EditorIntent[]) => {
    const { doc, headRev } = sessionStore.getState();
    editor.frame?.applyDesign(
      headRev,
      intents.at(-1)?.doc ?? doc,
      intents.flatMap((intent) => intent.patches),
    );
  };
  const follow = async () => {
    while (next !== undefined) {
      const change = next;
      next = undefined;
      const intents = await make(change);
      if (cancelled) return;
      if (intents) shown = intents;
      if (dropped) continue;
      show(shown);
      await new Promise((resolve) => setTimeout(resolve, SHOW_MS));
    }
    showing = undefined;
  };
  const cancel = () => {
    cancelled = true;
    next = undefined;
    show([]);
  };
  const save = async () => {
    await showing;
    if (cancelled) return;
    const { commitStroke, readOnly } = sessionStore.getState();
    if (readOnly || !shown.length) cancel();
    else await commitStroke(shown, label);
  };
  return {
    to(change) {
      next = change;
      showing ??= follow();
    },
    drop() {
      dropped = true;
      void save();
    },
    cancel,
  };
}

const cardOf = ({ editor }: EditorShell, prefab: string) =>
  editor.manifest.palette?.items.find((item) => item.prefab === prefab);

/** Where a thing stands once it was dragged by some page pixels from a page point, in the game's own space. */
function dragged(shell: EditorShell, entity: Entity, at: PagePoint) {
  const { editor, snap } = shell;
  const { compareRoot, frame, manifest, session } = editor;
  const start = entityPose(entity.props);
  const from = useCanvasView.getState().places.get(entity.id) ?? framePoint(compareRoot, at) ?? { x: 0.5, y: 0.5 };
  if (!manifest.capabilities?.includes('editor.project'))
    return async (by: PagePoint) => {
      const to = movedPlace(compareRoot, from, by);
      return movePose(start, 'translate', { x: to.x - from.x, y: to.y - from.y }, manifest, snap);
    };
  const ask = async ({ x, y }: NormalizedPoint) =>
    x < 0 || x > 1 || y < 0 || y > 1 ? null : frame?.project(x, y, entity.prefab).catch(() => null);
  const origin = ask(from);
  /* As the v1 editor: in 2D and for a sprite on a painted backdrop the picture's plane, else the ground. */
  const painted =
    Boolean(session.doc.globals['scenery.backdrop']) && cardOf(shell, entity.prefab)?.tag === 'painted-sprite';
  const kept = manifest.dimension === '2d' || painted ? 2 : 1;
  return async (by: PagePoint): Promise<Pose | undefined> => {
    const [old, spot] = await Promise.all([origin, ask(movedPlace(compareRoot, from, by))]);
    if (!old || !spot) return undefined;
    const position = start.position.map((value, axis) => value + spot[axis]! - old[axis]!) as Pose['position'];
    const pose = { ...start, ...projectedPose(position, snap) };
    pose.position[kept] = start.position[kept];
    return pose;
  };
}

/** The things in the level the game is showing: the design's own entities. Their changes are saved with it. */
export function levelThings(shell: EditorShell): PlacedThings {
  const { editor, sessionStore } = shell;
  const { frame, manifest, session } = editor;
  const { entities } = session.doc;
  const handles = ({ prefab }: Entity) => {
    const gizmos = manifest.gizmos?.[prefab] ?? [];
    const scenery = prefab.startsWith('scenery:');
    return { moves: scenery || gizmos.includes('translate'), turns: scenery || gizmos.includes('rotateYaw') };
  };
  const canHold = (id: string) => entities[id] !== undefined && handles(entities[id]).moves;
  return {
    ids: [
      ...session.selection.filter((id) => entities[id]),
      ...Object.values(entities)
        .filter((entity) => !session.selection.includes(entity.id) && Object.values(handles(entity)).some(Boolean))
        .map(({ id }) => id),
    ].slice(0, FOLLOWED),
    thing(id) {
      const entity = id === undefined ? undefined : entities[id];
      if (!entity) return undefined;
      const { moves, turns } = handles(entity);
      const free = !session.readOnly;
      const label = cardOf(shell, entity.prefab)?.label ?? entity.prefab;
      return { id: entity.id, label, moves: free && moves, turns: free && turns };
    },
    remove(ids) {
      const { commitStroke, doc, readOnly, setSelection } = sessionStore.getState();
      const [only, ...others] = ids;
      const rest = session.selection.filter((id) => !ids.includes(id));
      setSelection(rest);
      frame?.select(rest);
      /* Where only the agent can change the design, each is asked of it. */
      if (readOnly || !others.length) return ids.forEach((id) => editor.onDelete(id));
      const label = `Removed ${only && doc.entities[only]?.prefab} and ${others.length} more`;
      void commitStroke(
        chain(doc, ids, (now, id) => deleteEntityIntent(now, id, label)),
        label,
      );
    },
    move(all, at) {
      const ids = all.filter(canHold);
      const first = entities[ids[0] ?? ''];
      if (!first) return shownInGame<PagePoint>(shell, '', async () => []);
      const label = `Moved ${first.prefab}`;
      const start = entityPose(first.props).position;
      const drag = dragged(shell, first, at);
      return shownInGame<PagePoint>(shell, label, async (by) => {
        const pose = await drag(by);
        if (!pose || pose.position.every((value, axis) => value === start[axis])) return pose && [];
        /* The others keep their distances from it. */
        const beside = (old: Pose) => ({
          ...old,
          position: old.position.map((value, axis) => value + pose.position[axis]! - start[axis]!) as Pose['position'],
        });
        return chain(sessionStore.getState().doc, ids, (now, id) =>
          updateEntityPoseIntent(now, id, id === first.id ? pose : beside(entityPose(now.entities[id]!.props)), label),
        );
      });
    },
    turn(id) {
      const entity = entities[id];
      if (!entity) return shownInGame<number>(shell, '', async () => []);
      const start = entityPose(entity.props);
      const label = `Turned ${entity.prefab}`;
      return shownInGame<number>(shell, label, async (clockwise) => {
        const rotationY = turned(start.rotationY, clockwise, manifest);
        if (rotationY === start.rotationY) return [];
        return chain(sessionStore.getState().doc, [id], (now) =>
          updateEntityPoseIntent(now, id, { ...start, rotationY }, label),
        );
      });
    },
  };
}
