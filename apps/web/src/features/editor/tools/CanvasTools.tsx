import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import '../../../components/glass/glass-editor-canvas.css';
import { FocusZone, useFocusable } from '../../../lib/input';
import { stepCursor, type NormalizedPoint } from '../canvas';
import {
  framePoint,
  thingAt,
  thingsBetween,
  useCanvasView,
  useFollowed,
  useThingBox,
  type PagePoint,
} from '../canvas-view';
import { EDITOR_FOCUS_ZONES } from '../focus';
import { usePlaceTarget } from '../place/target';
import { EDITOR_TOOLS, EditorIcon, SEVERAL, useEditorShell } from '../shell';
import { useAdding, useAddingEnds } from './adding';
import { useCanvasKeys } from './canvas-keys';
import { fingerTakes } from './gestures';
import { MoveHandle, TurnHandle } from './Handles';
import { useHand, useSpaceHand } from './hand';
import { useMapTools } from './map-tools';
import { sayLocked, usePlacedThings, type CanvasThings, type PlacedThing } from './placed-things';
import { groupOf, tapped } from './thing-names';
import { usePress, type By, type Drag, type Press } from './press';
import { useGameRings } from './rings';

const overTrash = ({ x, y }: PagePoint) =>
  document.elementFromPoint?.(x, y)?.closest('[data-editor-tool="trash"]') != null;

/**
 * Properties are open for the one selected thing: on desktop for whatever is selected (V2CellarArenaDesktop), elsewhere
 * once Edit opened them. They close with it.
 */
function useProperties({ selection, thing: find }: CanvasThings) {
  const { openProperties, size, thing: open } = useEditorShell();
  const adding = useAdding();
  const count = selection.length;
  /* One that was added is already some of several: the panel stays the same with the next. */
  const several = count > 1 || (adding && count === 1);
  const selected = count === 1 ? find(selection[0])?.id : undefined;
  const show = (ids: readonly string[], edit = false) => {
    const { length } = ids;
    const thing = length === 1 ? find(ids[0]) : undefined;
    if (length > 1 || (adding && length === 1)) {
      if (adding || edit || size === 'desktop' || open)
        openProperties({ id: SEVERAL, label: `${length} thing${length > 1 ? 's' : ''}` });
    } else if (thing && (edit || size === 'desktop' || open)) openProperties({ id: thing.id, label: thing.label });
    else if (!thing && open) openProperties(undefined);
  };
  const latest = useRef(show);
  latest.current = show;
  const listed = useCanvasView((view) => view.listed);
  useEffect(() => {
    if (listed === undefined || listed !== selected) latest.current(selection);
  }, [selected, count, several, listed]);
  return show;
}

/** A map marks what is selected itself. */
const NO_RINGS: readonly PlacedThing[] = [];

/** The four tools' work on the canvas, over the running game or an open map scene and under the navs. */
export function CanvasTools() {
  const { editor, tool } = useEditorShell();
  const things = usePlacedThings();
  const { arena, frame } = editor;
  useFollowed(frame, things.ids, arena?.watch);
  useSpaceHand();
  const selected = things.selection.flatMap((id) => things.thing(id) ?? []);
  /* A card in hand has the canvas. A test's has no surface of its own. */
  const card = usePlaceTarget()?.card !== undefined;
  const only = selected.length === 1 && (tool === 'select' || tool === 'edit') && !card ? selected[0] : undefined;
  const carry = useCarry(things);
  const inGame = useGameRings(things.map ? NO_RINGS : selected);
  useAddingEnds(card);
  const focusable = !card && !arena?.focusSuspended;
  const handles = only && (
    <>
      {only.moves ? <MoveHandle carry={(at) => carry([only.id], at)} /> : null}
      {only.turns ? <TurnHandle turn={() => things.turn(only.id)} /> : null}
    </>
  );
  return (
    <FocusZone
      id={EDITOR_FOCUS_ZONES.things}
      className={things.map ? 'ogm-board cat ev-canvas on-map' : 'ogm-board cat ev-canvas'}
      focusable={focusable}
    >
      <Surface things={things} carry={carry} focusable={focusable} />
      {/* The map marks what is selected itself. A piece it moved can have another id, and keeps its handles. */}
      {things.map
        ? only && (
            <div className="ent" style={things.map.box(only.id)}>
              {only.thing.locked ? <LockMark /> : null}
              {handles}
            </div>
          )
        : selected.map(({ id, thing, wave }) => (
            <Ring key={id} id={id} locked={thing.locked} wave={wave} inGame={inGame.has(id)}>
              {handles}
            </Ring>
          ))}
      {/* Every thing of a later wave says which (prototypes/ui/editor-select-many, "wave"). */}
      {(editor.manifest.editor?.waves ? things.ids : []).map((id) => {
        const wave = things.selection.includes(id) ? undefined : things.thing(id)?.wave;
        return wave && wave > 1 ? <WaveMark key={id} id={id} wave={wave} /> : null;
      })}
    </FocusZone>
  );
}

const LockMark = () => (
  <span className="mark">
    <EditorIcon name="lock" size={14} stroke={2.4} />
  </span>
);

const WaveNumber = ({ wave, refused }: { wave?: number; refused?: boolean }) =>
  wave && wave > 1 ? (
    <span className="mark" data-wave data-refused={refused || undefined}>
      {wave}
    </span>
  ) : null;

function WaveMark({ id, wave }: { id: string; wave: number }) {
  const box = useThingBox(id);
  return box ? (
    <div className="ent" style={box}>
      <WaveNumber wave={wave} />
    </div>
  ) : null;
}

type RingProps = { id: string; locked?: boolean; wave?: number; inGame: boolean; children: ReactNode };

/** What goes with a selected thing. The ring itself only where the game has not drawn it. */
function Ring({ id, locked, wave, inGame, children }: RingProps) {
  const box = useThingBox(id);
  const refused = useCanvasView((view) => view.refused) && !locked;
  return box ? (
    <div className="ent" style={box}>
      {inGame ? null : <div className="selring" data-locked={locked} data-refused={refused || undefined} />}
      {locked ? <LockMark /> : <WaveNumber wave={wave} refused={refused} />}
      {children}
    </div>
  ) : null;
}

/** Drags things over the canvas: they move, or are deleted where they are let go on the Trash button. */
function useCarry(things: CanvasThings) {
  return (ids: readonly string[], from: PagePoint): Drag => {
    const held = things.move(ids, from);
    const mark = (over: boolean) => useCanvasView.setState({ overTrash: over });
    return {
      move(at) {
        held.to({ x: at.x - from.x, y: at.y - from.y });
        mark(overTrash(at));
      },
      end(at) {
        mark(false);
        if (!overTrash(at)) return held.drop();
        held.cancel();
        things.remove(ids);
      },
      cancel() {
        mark(false);
        held.cancel();
      },
    };
  };
}

/** Takes the touches, the mouse and the keyboard's cursor for the tool that is on. */
function Surface({
  things,
  carry,
  focusable,
}: {
  things: CanvasThings;
  carry: ReturnType<typeof useCarry>;
  focusable: boolean;
}) {
  const { category, editor, size, tool } = useEditorShell();
  const { arena, compareRoot, frame } = editor;
  const { map, readOnly, select, selection } = things;
  const { ref } = useFocusable({ focusable });
  const hand = useHand(ref);
  const showProperties = useProperties(things);
  const adding = useAdding();
  const latest = useRef(things);
  latest.current = things;
  const [box, setBox] = useState<{ from: PagePoint; to: PagePoint }>();
  const [cursor, setCursor] = useState<NormalizedPoint>({ x: 0.5, y: 0.5 });
  const [byKeys, setByKeys] = useState(false);

  /** The thing at a point: the game knows best, and a finger beside a small one still means it. */
  const find = (at: PagePoint) => {
    if (map) return { found: { id: map.at(at) }, sure: Promise.resolve(map.at(at)) };
    const found = { id: compareRoot ? thingAt(compareRoot, at, size) : undefined };
    const spot = framePoint(compareRoot, at);
    const asked = (spot && frame?.pickAt(spot.x, spot.y).catch(() => [])) ?? Promise.resolve([]);
    return {
      found,
      sure: asked.then((targets) => {
        found.id = targets.find(({ kind, id }) => kind === 'entity' && things.thing(id))?.id ?? found.id;
        return found.id;
      }),
    };
  };
  const toggle = (id: string) => {
    const { selection: now } = latest.current;
    const group = groupOf(latest.current, id);
    const others = now.filter((other) => !group.includes(other));
    select(now.includes(id) ? others : [...others, ...group]);
  };
  const boxSelect = (from: PagePoint, adds: boolean): Drag => ({
    move: (to) => setBox({ from, to }),
    end(to) {
      setBox(undefined);
      if (!compareRoot) return;
      const boxed = map?.between(from, to) ?? thingsBetween(compareRoot, from, to, size);
      const whole = boxed.flatMap((id) => groupOf(things, id));
      select([...new Set(adds ? [...selection, ...whole] : whole)]);
    },
    cancel: () => setBox(undefined),
  });
  const begin = (at: PagePoint, by: By = 'mouse', withKey = false): Press => {
    if (tool === 'hand') return map ? {} : hand.press(at);
    /* Moves the view. An open map moves itself where a press has no drag. */
    const look = map ? undefined : hand.press(at).drag;
    if (arena?.selected !== undefined) {
      const spot = framePoint(compareRoot, at);
      return { tap: () => void (spot && arena.place(spot)), drag: by === 'finger' ? look : undefined };
    }
    if (!category?.canvas) return { drag: by === 'finger' ? look : undefined };
    const { found, sure } = find(at);
    const adds = tool === 'select' && (adding || withKey);
    if (tool === 'trash') return { tap: () => void sure.then((id) => id && things.remove([id])), drag: look };
    const tap = () =>
      void sure.then((id) => {
        if (adds) return id === undefined ? undefined : toggle(id);
        const ids = id === undefined ? [] : tapped(latest.current, id);
        select(ids);
        showProperties(ids, tool === 'edit');
      });
    if (tool === 'edit') return { tap, drag: look };
    const take = (id: string) => {
      const thing = things.thing(id);
      const isSelected = selection.includes(id);
      const taken = [...(isSelected || adds ? selection : []), ...(isSelected ? [] : tapped(things, id))];
      const others = [...new Set(taken)].filter((other) => other !== id);
      if (!isSelected) select([...others, id]);
      if (thing?.thing.locked) return void sayLocked(thing);
      return readOnly ? undefined : carry([id, ...others], at);
    };
    if (by === 'finger') {
      const id = fingerTakes(things, { at, found: found.id, stage: compareRoot, size, arena: arena?.active === true });
      return { tap, drag: id === undefined ? look : () => take(id) };
    }
    return { tap, drag: () => (found.id === undefined ? boxSelect(at, adds) : take(found.id)) };
  };
  const press = usePress(begin, hand);
  useMapTools(map !== undefined, begin);
  const hasCursor = byKeys && tool !== 'hand';
  useCanvasKeys(things, hasCursor);
  /** False where the key has nothing left to do, so that at an edge an arrow goes on to the next control. */
  const act = (key: string) => {
    if (tool === 'hand') return !map && hand.key(key);
    if (key === 'Enter' && compareRoot) {
      const { left, top, width, height } = compareRoot.getBoundingClientRect();
      begin({ x: left + cursor.x * width, y: top + cursor.y * height }).tap?.();
      return true;
    }
    const moved = stepCursor(cursor, key);
    if (!moved || (moved.x === cursor.x && moved.y === cursor.y)) return false;
    setCursor(moved);
    return true;
  };
  return (
    <>
      <div
        ref={ref}
        className="surface"
        style={map && { pointerEvents: 'none' }}
        data-tool={tool}
        role="application"
        aria-label={`${EDITOR_TOOLS.find(({ id }) => id === tool)?.label ?? 'Select'} on the canvas`}
        tabIndex={focusable ? 0 : -1}
        onKeyDown={(event: KeyboardEvent) => {
          if (!act(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onFocus={() => setByKeys(document.documentElement.dataset.focusInput !== 'pointer')}
        onBlur={() => setByKeys(false)}
        {...press}
      />
      {box ? <div className="boxed" style={boxStyle(box, compareRoot)} /> : null}
      {hasCursor ? <div className="cursor" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }} /> : null}
    </>
  );
}

export function boxStyle({ from, to }: { from: PagePoint; to: PagePoint }, stage: HTMLElement | null | undefined) {
  const { left = 0, top = 0 } = stage?.getBoundingClientRect() ?? {};
  return {
    left: Math.min(from.x, to.x) - left,
    top: Math.min(from.y, to.y) - top,
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  } satisfies CSSProperties;
}
