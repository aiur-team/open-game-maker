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
import { EDITOR_TOOLS, useEditorShell } from '../shell';
import { MoveHandle, TurnHandle } from './Handles';
import { useHand, useSpaceHand } from './hand';
import { usePlacedThings, type PlacedThings } from './placed-things';
import { usePress, type Drag, type Press } from './press';

const overTrash = ({ x, y }: PagePoint) =>
  document.elementFromPoint?.(x, y)?.closest('[data-editor-tool="trash"]') != null;

/** Selects things, here and in the running game. */
export function useSelect() {
  const { editor, sessionStore } = useEditorShell();
  return (ids: readonly string[]) => {
    sessionStore.getState().setSelection(ids);
    editor.frame?.select(ids);
  };
}

/**
 * Properties are open for the one selected thing: on desktop for whatever is selected (V2CellarArenaDesktop), elsewhere
 * once Edit opened them. They close with it.
 */
function useProperties({ thing: find }: PlacedThings) {
  const { editor, openProperties, size, thing: open } = useEditorShell();
  const { selection } = editor.session;
  const selected = selection.length === 1 ? find(selection[0])?.id : undefined;
  const show = (id: string | undefined, edit = false) => {
    const thing = find(id);
    if (thing && (edit || size === 'desktop' || open)) openProperties({ id: thing.id, label: thing.label });
    else if (!thing && open) openProperties(undefined);
  };
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => latest.current(selected), [selected]);
  return show;
}

/** The four tools' work on the canvas, over the running game and under the navs. */
export function CanvasTools() {
  const { editor, subcategory, tool } = useEditorShell();
  const things = usePlacedThings();
  const { arena, frame, session } = editor;
  useFollowed(frame, things.ids, arena?.watch);
  useSpaceHand();
  const selected = session.selection.flatMap((id) => things.thing(id) ?? []);
  /* A card in hand has the canvas, except a test's, which has no surface of its own. */
  const card = arena?.selected !== undefined && subcategory?.kind !== 'test';
  const only = selected.length === 1 && tool === 'select' && !card ? selected[0] : undefined;
  const carry = useCarry(things);
  return (
    <FocusZone
      id={EDITOR_FOCUS_ZONES.things}
      className="ogm-board cat ev-canvas"
      focusable={!card && !arena?.focusSuspended}
    >
      <Surface things={things} carry={carry} focusable={!card && !arena?.focusSuspended} />
      {selected.map(({ id }) => (
        <Ring key={id} id={id}>
          {only?.moves ? <MoveHandle carry={(at) => carry([id], at)} /> : null}
          {only?.turns ? <TurnHandle turn={() => things.turn(id)} /> : null}
        </Ring>
      ))}
    </FocusZone>
  );
}

function Ring({ id, children }: { id: string; children: ReactNode }) {
  const box = useThingBox(id);
  return box ? (
    <div className="ent" style={box}>
      <div className="selring" />
      {children}
    </div>
  ) : null;
}

/** Drags things over the canvas: they move, or are deleted where they are let go on the Trash button. */
function useCarry(things: PlacedThings) {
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
  things: PlacedThings;
  carry: ReturnType<typeof useCarry>;
  focusable: boolean;
}) {
  const { category, editor, size, tool } = useEditorShell();
  const { arena, compareRoot, frame, session } = editor;
  const { ref } = useFocusable({ focusable });
  const hand = useHand(ref);
  const select = useSelect();
  const showProperties = useProperties(things);
  const [box, setBox] = useState<{ from: PagePoint; to: PagePoint }>();
  const [cursor, setCursor] = useState<NormalizedPoint>({ x: 0.5, y: 0.5 });
  const [byKeys, setByKeys] = useState(false);

  /** The thing at a point: the game knows best, and a finger beside a small one still means it. */
  const find = (at: PagePoint) => {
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
  const boxSelect = (from: PagePoint): Drag => ({
    move: (to) => setBox({ from, to }),
    end(to) {
      setBox(undefined);
      if (compareRoot) select(thingsBetween(compareRoot, from, to, size));
    },
    cancel: () => setBox(undefined),
  });
  const begin = (at: PagePoint): Press => {
    if (tool === 'hand') return hand.press(at);
    if (arena?.selected !== undefined) {
      const spot = framePoint(compareRoot, at);
      return { tap: () => void (spot && arena.place(spot)) };
    }
    if (!category?.canvas) return {};
    const { found, sure } = find(at);
    if (tool === 'trash') return { tap: () => void sure.then((id) => id && things.remove([id])) };
    const tap = () =>
      void sure.then((id) => {
        select(id === undefined ? [] : [id]);
        showProperties(id, tool === 'edit');
      });
    if (tool === 'edit') return { tap };
    return {
      tap,
      drag() {
        const { id } = found;
        if (id === undefined) return boxSelect(at);
        const { readOnly, selection } = session;
        const others = selection.includes(id) ? selection.filter((other) => other !== id) : [];
        if (!selection.includes(id)) select([id]);
        return readOnly ? undefined : carry([id, ...others], at);
      },
    };
  };
  const press = usePress(begin, tool === 'hand' ? hand.pinch : undefined);
  /** False where the key has nothing left to do, so that at an edge an arrow goes on to the next control. */
  const act = (key: string) => {
    if (tool === 'hand') return hand.key(key);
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
      {byKeys && tool !== 'hand' ? (
        <div className="cursor" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }} />
      ) : null}
    </>
  );
}

function boxStyle({ from, to }: { from: PagePoint; to: PagePoint }, stage: HTMLElement | null | undefined) {
  const { left = 0, top = 0 } = stage?.getBoundingClientRect() ?? {};
  return {
    left: Math.min(from.x, to.x) - left,
    top: Math.min(from.y, to.y) - top,
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  } satisfies CSSProperties;
}
