import { thingOf, type DesignDoc, type Entity, type Pose } from '@ogm/contracts/browser';

import { entityPose, movePose, projectedPose, type NormalizedPoint } from '../canvas';
import { framePoint, movedPlace, useCanvasView, type PagePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { isLocked } from '../settings/control-inputs';
import {
  copyEntity,
  createEntityIntent,
  createStableId,
  deleteEntityIntent,
  updateEntityPoseIntent,
  updateThingIntent,
  type EditorIntent,
} from '../transactions';
import {
  around,
  cardLabel,
  chipOf,
  dataAfter,
  isRecord,
  isTaken,
  isWhereItWas,
  movedBy,
  sayNoRoom,
  shifted,
  turned,
  unlockedCopies,
  withOwn,
  type Axis,
  type Held,
  type Own,
  type PlacedThings,
  type Position,
} from './placed-things';

/** A game on an older core takes 120 messages a second, and a drag asks for each spot before it shows it. */
const SHOW_MS = 33;
/** The most things a game follows at once. */
const FOLLOWED = 500;

/** The design with the changes that still wait to be saved, so that a thing taken again goes on from where it is. */
const waiting = new WeakMap<EditorShell['sessionStore'], DesignDoc>();
const designOf = ({ sessionStore }: EditorShell) => waiting.get(sessionStore) ?? sessionStore.getState().doc;

/** Saves changes as one step. */
async function save({ sessionStore }: EditorShell, intents: readonly EditorIntent[], label: string) {
  const doc = intents.at(-1)?.doc;
  if (!doc) return;
  waiting.set(sessionStore, doc);
  try {
    await sessionStore.getState().commitStroke(intents, label);
  } finally {
    if (waiting.get(sessionStore) === doc) waiting.delete(sessionStore);
  }
}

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
  shell: EditorShell,
  label: string,
  make: (change: Change) => Promise<EditorIntent[] | undefined>,
): Held<Change> {
  const { editor, sessionStore } = shell;
  let next: Change | undefined;
  let shown: EditorIntent[] = [];
  let dropped = false;
  let cancelled = false;
  let showing: Promise<void> | undefined;
  /** The newest spot is one the game has no floor at. */
  let nowhere = false;
  const refuse = (refused: boolean) => {
    if (useCanvasView.getState().refused !== refused) useCanvasView.setState({ refused });
  };
  const show = (intents: readonly EditorIntent[]) => {
    const doc = intents.at(-1)?.doc ?? designOf(shell);
    const patches = intents.flatMap((intent) => intent.patches);
    try {
      /* The game may refuse a spot on the way, which its ring says. A refused last one is taken back when it is saved. */
      editor.frame?.applyDesign(sessionStore.getState().headRev, doc, patches, () => {
        if (intents === shown && !dropped && !cancelled) refuse(true);
      });
    } catch {
      /* The frame takes nothing while it loads. The next one shows it, and what is saved is not lost. */
    }
  };
  const follow = async () => {
    while (next !== undefined) {
      const change = next;
      next = undefined;
      const intents = await make(change);
      if (cancelled) return;
      nowhere = intents === undefined;
      if (intents) shown = intents;
      if (!dropped) refuse(nowhere);
      show(shown);
      if (!dropped) await new Promise((resolve) => setTimeout(resolve, SHOW_MS));
    }
    showing = undefined;
  };
  const cancel = () => {
    cancelled = true;
    next = undefined;
    refuse(false);
    show([]);
  };
  const land = async () => {
    await showing;
    if (cancelled) return;
    if (sessionStore.getState().readOnly || nowhere || !shown.length) cancel();
    else await save(shell, shown, label);
  };
  return {
    to(change) {
      next = change;
      showing ??= follow();
    },
    drop() {
      dropped = true;
      refuse(false);
      void land();
    },
    cancel,
  };
}

const paletteCard = ({ editor }: EditorShell, prefab: string) =>
  editor.manifest.palette?.items.find((item) => item.prefab === prefab);

const labelOf = (shell: EditorShell, prefab: string) =>
  cardLabel(shell, prefab) ?? paletteCard(shell, prefab)?.label ?? prefab;

/** What a drag leaves as it is. As the v1 editor: in 2D and for a sprite on a painted backdrop the depth, else the height. */
function keptAxis(shell: EditorShell, { prefab }: Entity): Axis {
  const { manifest, session } = shell.editor;
  const painted =
    Boolean(session.doc.globals['scenery.backdrop']) && paletteCard(shell, prefab)?.tag === 'painted-sprite';
  return manifest.dimension === '2d' || painted ? 2 : 1;
}

/** Where a thing stands once it was dragged by some page pixels from a page point, in the game's own space. */
function dragged(shell: EditorShell, entity: Entity, at: PagePoint) {
  const { editor, snap } = shell;
  const { compareRoot, frame, manifest } = editor;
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
  const kept = keptAxis(shell, entity);
  return async (by: PagePoint): Promise<Pose | undefined> => {
    const [old, spot] = await Promise.all([origin, ask(movedPlace(compareRoot, from, by))]);
    if (!old || !spot) return undefined;
    const position = start.position.map((value, axis) => value + spot[axis]! - old[axis]!) as Pose['position'];
    const pose = { ...start, ...projectedPose(position, snap) };
    pose.position[kept] = start.position[kept];
    return pose;
  };
}

/** One change of what a thing holds beside its place. */
function made(doc: DesignDoc, id: string, { facing, thing, data }: Own, name: string): EditorIntent {
  const entity = doc.entities[id]!;
  if (facing !== undefined) {
    const pose = { ...entityPose(entity.props), rotationY: Number(facing) };
    return updateEntityPoseIntent(doc, id, pose, `Turned ${name}`);
  }
  const done = thing && 'locked' in thing ? (thing.locked ? 'Locked' : 'Unlocked') : 'Changed';
  const own = thing && ((withOwn(entity, thing).props.thing ?? {}) as Record<string, unknown>);
  return updateThingIntent(
    doc,
    id,
    { ...(own && { thing: own }), ...(data && { data: dataAfter(data, entity.props.data) }) },
    `${done} ${name}`,
  );
}

/** Offers the poses beside these things where the game takes copies of them, the nearest first, until one is taken. */
async function besideThem(
  shell: EditorShell,
  things: readonly Entity[],
  take: (sets: readonly (readonly Pose[])[]) => boolean,
  { times = 1, near }: { times?: number; near?: Entity } = {},
) {
  const { compareRoot, frame } = shell.editor;
  const { left = 0, top = 0, width = 0, height = 0 } = compareRoot?.getBoundingClientRect() ?? {};
  const [first] = things;
  if (!first || !frame) return;
  const anchor = near ?? first;
  const drag = dragged(shell, anchor, { x: left + width / 2, y: top + height / 2 });
  const from = entityPose(first.props).position;
  /* Each set of copies has a spot of its own, free of the others. */
  const sets: Pose[][] = [];
  for (const by of around(shell.size)) {
    const to = await drag(by);
    if (!to) continue;
    const poses = things.map(({ props }) => {
      const pose = entityPose(props);
      return { ...pose, position: movedBy(pose.position, from, to.position) };
    });
    const answers = await Promise.all(
      things.map(({ prefab }, index) => frame.validatePlacement(prefab, poses[index]!)),
    );
    const spots = poses.map(({ position }) => position);
    if (
      !answers.every(({ ok }) => ok) ||
      isTaken(
        spots,
        sets.flat().map(({ position }) => position),
      )
    )
      continue;
    sets.push(poses);
    if (sets.length < times) continue;
    if (take(sets)) return;
    /* Taken in the meantime: look further. */
    sets.length = 0;
  }
  /* Fewer than asked for: those there is room for, and say so. */
  if (sets.length) take(sets);
  sayNoRoom();
}

const spotOf = ({ props }: Entity) => entityPose(props).position;

/** Moves each thing to the nearest spot beside another that the game takes for it, all of them or none. */
async function moveThemBeside(shell: EditorShell, ids: readonly string[], near: string): Promise<boolean> {
  const { editor, sessionStore, size } = shell;
  const { compareRoot, frame } = editor;
  const { entities } = designOf(shell);
  const anchor = entities[near];
  if (!anchor || !frame) return false;
  const { left = 0, top = 0, width = 0, height = 0 } = compareRoot?.getBoundingClientRect() ?? {};
  const drag = dragged(shell, anchor, { x: left + width / 2, y: top + height / 2 });
  const standing = () =>
    Object.values(designOf(shell).entities)
      .filter(({ id }) => !ids.includes(id))
      .map(spotOf);
  const to = new Map<string, Position>();
  let ways = around(size);
  for (const id of ids) {
    const { prefab, props } = entities[id]!;
    const kept = keptAxis(shell, entities[id]!);
    for (const by of ways) {
      const beside = await drag(by);
      if (!beside) continue;
      const pose = { ...entityPose(props), position: [...beside.position] as Position };
      /* Beside a lantern on a wall, a crate stays on the ground. */
      pose.position[kept] = spotOf(entities[id]!)[kept];
      if (isTaken([pose.position], [...to.values(), ...standing()])) continue;
      if (!(await frame.validatePlacement(prefab, pose)).ok) continue;
      to.set(id, pose.position);
      ways = ways.filter((way) => way !== by);
      break;
    }
  }
  const doc = designOf(shell);
  const isThere = ids.length > 0 && to.size === ids.length && ids.every((id) => doc.entities[id]);
  if (!isThere || isTaken([...to.values()], standing())) {
    sayNoRoom('it');
    return false;
  }
  const from = ids.map((id) => ({ id, position: spotOf(doc.entities[id]!) }));
  if (sessionStore.getState().readOnly || isWhereItWas(from, to)) return false;
  const label = `Moved ${labelOf(shell, doc.entities[ids[0]!]!.prefab)}`;
  /* Only the place: a turn made in the meantime stays. */
  const moved = chain(doc, ids, (now, id) =>
    updateEntityPoseIntent(now, id, { ...entityPose(now.entities[id]!.props), position: to.get(id)! }, label),
  );
  void save(shell, moved, label);
  return true;
}

/** What the properties do to the things of a level. */
function levelChanges(
  shell: EditorShell,
  canHold: (id: string) => boolean,
): Pick<PlacedThings, 'put' | 'shift' | 'set' | 'preview' | 'copy' | 'moveBeside'> {
  const { editor, sessionStore } = shell;
  const { frame, session } = editor;
  const nameOf = (id: string) => labelOf(shell, designOf(shell).entities[id]?.prefab ?? id);
  return {
    put(id, to) {
      const label = `Moved ${nameOf(id)}`;
      const moved = chain(designOf(shell), [id], (now) => {
        const pose = entityPose(now.entities[id]!.props);
        return updateEntityPoseIntent(now, id, { ...pose, position: to(pose.position) }, label);
      });
      void save(shell, moved, label);
    },
    shift(all) {
      const ids = all.filter(canHold);
      const label = `Moved ${nameOf(ids[0] ?? '')}`;
      return shownInGame<Position>(shell, label, async (by) =>
        by.every((value) => value === 0)
          ? []
          : chain(designOf(shell), ids, (now, id) => {
              const pose = entityPose(now.entities[id]!.props);
              return updateEntityPoseIntent(now, id, { ...pose, position: shifted(pose.position, by) }, label);
            }),
      );
    },
    set(ids, change) {
      const changed = chain(designOf(shell), ids, (now, id) => made(now, id, change, nameOf(id)));
      if (changed.length) void save(shell, changed, changed[0]!.label);
    },
    preview(ids, change) {
      const changed = chain(session.doc, ids, (now, id) => made(now, id, change, nameOf(id)));
      return { doc: changed.at(-1)?.doc ?? session.doc, patches: changed.flatMap(({ patches }) => patches) };
    },
    moveBeside: async (ids, near) => ids.every(canHold) && moveThemBeside(shell, ids, near),
    async copy(ids, { times, near } = {}) {
      const things = ids.flatMap((id) => designOf(shell).entities[id] ?? []);
      const label = `Copied ${things[0] && labelOf(shell, things[0].prefab)}`;
      const anchor = near === undefined ? undefined : designOf(shell).entities[near];
      await besideThem(
        shell,
        things,
        (sets) => {
          if (sessionStore.getState().readOnly) return true;
          let doc = designOf(shell);
          /* What was placed since it was asked for counts too. */
          const spots = Object.values(doc.entities).map(({ props }) => entityPose(props).position);
          if (
            isTaken(
              sets.flat().map(({ position }) => position),
              spots,
            )
          )
            return false;
          const copies = sets.flatMap((poses) =>
            unlockedCopies(things.map((thing) => copyEntity(thing, createStableId('e_')))).map((copy, index) => {
              copy.props.pose = poses[index];
              return copy;
            }),
          );
          const intents = copies.map((copy) => {
            const intent = createEntityIntent(doc, copy, label);
            ({ doc } = intent);
            return intent;
          });
          void save(shell, intents, label);
          const made = copies.map(({ id }) => id);
          sessionStore.getState().setSelection(made);
          frame?.select(made);
          return true;
        },
        { times, near: anchor },
      );
    },
  };
}

/** The game's own things as the design has them, then those of the creator as they were placed: their ids begin with the time. */
const byAge = (one: string, other: string) => {
  const [isNew, otherIsNew] = [one.startsWith('e_'), other.startsWith('e_')];
  if (isNew !== otherIsNew) return isNew ? 1 : -1;
  return isNew ? (one < other ? -1 : 1) : 0;
};

/** The things in the level the game is showing: the design's own entities. Their changes are saved with it. */
export function levelThings(shell: EditorShell): PlacedThings {
  const { editor, sessionStore, snap } = shell;
  const { frame, manifest, session } = editor;
  const { entities } = session.doc;
  const chipFor = (prefab: string) => chipOf(shell, ({ id }) => id === prefab, { canvas: 'level' });
  /* What can be placed by a card can be placed elsewhere, whatever handles the game declares. */
  const handles = ({ prefab }: Entity) => {
    const gizmos = manifest.gizmos?.[prefab] ?? [];
    const scenery = prefab.startsWith('scenery:');
    return {
      moves: scenery || gizmos.includes('translate') || chipFor(prefab) !== undefined,
      turns: scenery || gizmos.includes('rotateYaw'),
    };
  };
  const [upward, ground]: [Axis, readonly Axis[]] = manifest.dimension === '2d' ? [2, [0, 1]] : [1, [0, 2]];
  const isHandled = (entity: Entity) => Object.values(handles(entity)).some(Boolean);
  const idsOf = (is: (entity: Entity) => boolean) =>
    Object.values(entities)
      .filter(is)
      .map(({ id }) => id);
  const canHold = (id: string) => entities[id] !== undefined && handles(entities[id]).moves;
  return {
    disabled: isLocked(session),
    error: session.error,
    ids: [
      ...session.selection.filter((id) => entities[id]),
      ...idsOf(isHandled).filter((id) => !session.selection.includes(id)),
    ].slice(0, FOLLOWED),
    all: (kind) => idsOf(kind === undefined ? isHandled : ({ prefab }) => prefab === kind).sort(byAge),
    thing(id) {
      const entity = id === undefined ? undefined : entities[id];
      if (!entity) return undefined;
      const { moves, turns } = handles(entity);
      const free = !session.readOnly;
      const { id: own, prefab, props } = entity;
      const { position, rotationY } = entityPose(props);
      return {
        ...{ id: own, label: labelOf(shell, prefab), moves: free && moves, turns: free && turns },
        ...{ kind: prefab, thing: thingOf(entity), chip: chipFor(prefab) },
        data: isRecord(props.data) ? props.data : {},
        spot: {
          position,
          ground: moves ? ground : [],
          raise: manifest.gizmos?.[prefab]?.includes('elevate') ? upward : undefined,
          step: snap.enabled ? snap.grid : 1,
        },
        facing: turns ? turned(rotationY, 0, manifest) : undefined,
      };
    },
    marked: (is) => idsOf((entity) => is(thingOf(entity))),
    remove(ids) {
      const { readOnly, setSelection } = sessionStore.getState();
      const [first, ...others] = ids.flatMap((id) => entities[id] ?? []);
      const rest = session.selection.filter((id) => !ids.includes(id));
      setSelection(rest);
      frame?.select(rest);
      /* Where only the agent can change the design, each is asked of it. */
      if (readOnly) return ids.forEach((id) => editor.onDelete(id));
      const more = others.length ? ` and ${others.length} more` : '';
      const label = `Removed ${first && labelOf(shell, first.prefab)}${more}`;
      const removed = chain(designOf(shell), ids, (now, id) => deleteEntityIntent(now, id, label));
      void save(shell, removed, label);
    },
    move(all, at) {
      const ids = all.filter(canHold);
      const first = designOf(shell).entities[ids[0] ?? ''];
      if (!first) return shownInGame<PagePoint>(shell, '', async () => []);
      const label = `Moved ${labelOf(shell, first.prefab)}`;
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
        return chain(designOf(shell), ids, (now, id) =>
          updateEntityPoseIntent(now, id, id === first.id ? pose : beside(entityPose(now.entities[id]!.props)), label),
        );
      });
    },
    turn(id) {
      const entity = designOf(shell).entities[id];
      if (!entity) return shownInGame<number>(shell, '', async () => []);
      const start = entityPose(entity.props);
      const label = `Turned ${labelOf(shell, entity.prefab)}`;
      return shownInGame<number>(shell, label, async (clockwise) => {
        const rotationY = turned(start.rotationY, clockwise, manifest);
        if (rotationY === start.rotationY) return [];
        return chain(designOf(shell), [id], (now) => updateEntityPoseIntent(now, id, { ...start, rotationY }, label));
      });
    },
    ...levelChanges(shell, canHold),
  };
}
