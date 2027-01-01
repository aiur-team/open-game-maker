import { useEffect, useRef } from 'react';

import { isTyping, keyTarget, openModals } from '../../../lib/input';
import { usePointing } from '../point/point-store';
import { useEditorShell } from '../shell';
import { PRESSED } from './hand';
import type { CanvasThings, Held, Position } from './placed-things';

/** Arrows that come no further apart than this are one step for Undo. */
const TOGETHER_MS = 250;
/** How many steps an arrow goes with Shift. */
const FAR = 5;

/** Across and down, as the picture is seen. */
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

type Nudge = { ids: readonly string[]; held: Held<Position>; by: Position; timer?: ReturnType<typeof setTimeout> };

/** Moves things by arrows, and saves them once the arrows stop. */
function useNudge() {
  const going = useRef<Nudge>(undefined);
  const end = (how: 'drop' | 'cancel') => {
    const now = going.current;
    going.current = undefined;
    if (!now) return false;
    clearTimeout(now.timer);
    now.held[how]();
    return true;
  };
  const latest = useRef(end);
  latest.current = end;
  useEffect(() => {
    const stop = () => void latest.current('drop');
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('blur', stop);
    };
  }, []);
  return {
    end,
    by(things: CanvasThings, [across, down]: readonly [number, number], steps: number) {
      const { selection } = things;
      if (going.current && going.current.ids.join() !== selection.join()) end('drop');
      const lead = selection.flatMap((id) => things.thing(id) ?? []).find(({ moves }) => moves);
      if (!lead?.spot.ground.length) return;
      const now = (going.current ??= { ids: selection, held: things.shift(selection), by: [0, 0, 0] });
      const { ground, step } = lead.spot;
      now.by = now.by.map((value, axis) => {
        const way = axis === ground[0] ? across : axis === ground[1] ? down : 0;
        return Number((value + way * steps * step).toFixed(6));
      }) as Position;
      now.held.to(now.by);
      clearTimeout(now.timer);
      now.timer = setTimeout(() => latest.current('drop'), TOGETHER_MS);
    },
  };
}

/**
 * The keyboard's shortcuts for what is selected: arrows move it, Shift five steps, Delete deletes it, and Ctrl or Cmd
 * with D copies it, with A selects everything, with Z and Shift+Z undoes and redoes. Not while typing or behind a dialog. Arrows stay with the
 * keyboard's cursor while that shows, and with a button that has the focus. A controller moves only those two.
 */
export function useCanvasKeys(things: CanvasThings, hasCursor: boolean): void {
  const { editor, tool } = useEditorShell();
  const nudge = useNudge();
  const chord = (key: string, { shiftKey, repeat }: KeyboardEvent) => {
    const { canRedo, canUndo } = editor.session;
    if (key === 'z' && shiftKey) return void (nudge.end('drop') || (canRedo && editor.onRedo()));
    /* What is not saved yet is the last step. */
    if (key === 'z') return void (nudge.end('cancel') || (canUndo && editor.onUndo()));
    if (key === 'a' && !shiftKey) {
      const all = things.all();
      return all.length ? things.select(all) : false;
    }
    if (key !== 'd' || shiftKey || !things.selection.length) return false;
    nudge.end('drop');
    if (!repeat && !things.disabled) things.copy(things.selection);
  };
  const plain = (event: KeyboardEvent) => {
    const { disabled, selection } = things;
    if (!selection.length || disabled) return false;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      nudge.end('cancel');
      return void (event.repeat || things.remove(selection));
    }
    const way = ARROWS[event.key];
    if (!way || hasCursor || tool === 'hand' || keyTarget(event)?.closest(PRESSED)) return false;
    nudge.by(things, way, event.shiftKey ? FAR : 1);
  };
  const press = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    if (document.documentElement.dataset.focusInput === 'gamepad') return;
    /* Pointing from the chat is no tool: no key moves, deletes or undoes anything meanwhile (#4467). */
    if (usePointing.getState().on) return;
    const withKey = event.ctrlKey || event.metaKey;
    /* A slider has no Undo of its own. */
    if (isTyping(event) && !(withKey && keyTarget(event)?.matches('input[type="range"]'))) return;
    if (openModals().length) return;
    if ((withKey ? chord(event.key.toLowerCase(), event) : plain(event)) === false) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    /* Before the arrows that move the focus. */
    const down = (event: KeyboardEvent) => latest.current(event);
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);
}
