import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import './glass-grip.css';

const rowsBeside = (row: Element | null | undefined) =>
  Array.from(row?.parentElement?.children ?? []).filter((each) => each.matches('[data-grip-row]'));

/** The place under the pointer. Beside a single column its height alone says which. */
function placeUnder(rows: Element[], { clientX, clientY }: PointerEvent): number {
  const level = rows.filter((each) => {
    const { top, bottom } = each.getBoundingClientRect();
    return clientY >= top && clientY < bottom;
  });
  const under = level.find((each) => {
    const { left, right } = each.getBoundingClientRect();
    return clientX >= left && clientX < right;
  });
  return rows.indexOf((under ?? (level.length === 1 && columns(rows[0]) === 1 ? level[0] : undefined))!);
}

/** Whether the row still lies under the pointer once it is there: a short one that passed a tall one would go back. */
function settles(row: Element | undefined, other: Element | undefined, y: number): boolean {
  if (!row || !other) return false;
  const [from, to] = [row.getBoundingClientRect(), other.getBoundingClientRect()];
  if (to.top === from.top) return true;
  return to.top > from.top ? y >= to.bottom - from.height : y < to.top + from.height;
}

/** How many rows stand side by side. */
function columns(row: Element | null | undefined): number {
  const [first, ...rest] = rowsBeside(row).map((each) => each.getBoundingClientRect());
  return 1 + rest.filter(({ top, left }) => top === first!.top && left !== first!.left).length;
}

/**
 * The handle that moves a row of a short list: drag it, or press it and then use the arrow keys, on a keyboard or a
 * controller. The row it moves is the closest `[data-grip-row]`, and its siblings are the other places. They may also
 * stand in columns.
 */
export function GlassGrip({
  label,
  index,
  count,
  onMove,
}: {
  label: string;
  index: number;
  count: number;
  onMove(to: number): void;
}) {
  const [held, setHeld] = useState(false);
  const [dragged, setDragged] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const moving = useRef(false);
  const dropped = useRef(false);
  const move = (to: number) => {
    if (to === index || to < 0 || to >= count) return;
    moving.current = true;
    onMove(to);
  };
  // The row that changes places is put into the page anew, which takes the focus from it.
  useLayoutEffect(() => {
    if (moving.current) button.current?.focus();
    moving.current = false;
  }, [index]);
  // On the window, since a row that is put in anew also loses the pointer.
  useEffect(() => {
    if (!dragged) return;
    const follow = (event: PointerEvent) => {
      const rows = rowsBeside(button.current?.closest('[data-grip-row]'));
      const to = placeUnder(rows, event);
      if (!settles(rows[index], rows[to], event.clientY)) return;
      if (to !== index && to >= 0 && to < count) dropped.current = true;
      move(to);
    };
    const end = () => setDragged(false);
    window.addEventListener('pointermove', follow);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const column = columns(button.current?.closest('[data-grip-row]'));
    const step = {
      ArrowUp: -column,
      ArrowDown: column,
      ...(column > 1 && { ArrowLeft: -1, ArrowRight: 1 }),
    }[event.key];
    if (!held || (!step && event.key !== 'Escape')) return;
    // While it is held the arrows move the row, not the focus, and Escape puts it down instead of leaving the page.
    event.preventDefault();
    event.stopPropagation();
    // Above a short last line of a grid, down is its end.
    const hasLineBelow = Math.floor(index / column) < Math.floor((count - 1) / column);
    if (step) move(step > 1 && hasLineBelow ? Math.min(index + step, count - 1) : index + step);
    else setHeld(false);
  };
  return (
    <button
      ref={button}
      type="button"
      className="ogm-glass-grip"
      aria-label={label}
      aria-pressed={held || dragged}
      onPointerDown={() => {
        dropped.current = false;
        setDragged(true);
      }}
      onClick={(event) => {
        // The click that ends a drag is no press. It may never come, when the row was put in anew: a key or a
        // controller, whose clicks have no count, always presses.
        if (!dropped.current || event.detail === 0) setHeld(!held);
        dropped.current = false;
      }}
      onBlur={() => {
        if (!moving.current) setHeld(false);
      }}
      onKeyDown={onKeyDown}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
        {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.7" />))}
      </svg>
    </button>
  );
}
