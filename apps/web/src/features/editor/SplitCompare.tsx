import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';

import { GlassOrb, GlassTag } from '../../components/glass';

type Props = {
  /** The game frame as it looked with the saved values. */
  before: string;
  /** The element the live game fills; the compare layer covers it exactly. */
  root: HTMLElement;
  /** What covers a part of the game: the divider stays in the part it leaves free. */
  panel?: Element | null;
  /** In the editor's look panel (prototypes/ui/editor-look) the line ends at the panel, between the two words. */
  isBoard?: boolean;
};

/** Before/after split over the live game: saved look left of the divider, the live frame right of it. */
export function SplitCompare({ before, root, panel, isBoard = false }: Props) {
  const [split, setSplit] = useState(50);
  const layer = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // The part of the game the panel leaves visible: a full-width sheet (phone portrait) hides the bottom, a
  // full-height drawer (landscape) the right side. The divider, handle and tags stay in that part.
  const [visible, setVisible] = useState<{
    width: number;
    height: number;
    frame: number;
    root: number;
    game: DOMRect;
  }>();
  useLayoutEffect(() => {
    const place = () => {
      const box = root.getBoundingClientRect();
      const over = panel?.getBoundingClientRect();
      /* A sheet hides the bottom, a panel or drawer the right side. */
      const sheet = over && over.width > box.width * 0.6 && over.top > box.top;
      const drawer = over && !sheet && over.left > box.left && over.width > 0;
      setVisible({
        width: drawer ? Math.min(over.left, box.right) - box.left : box.width,
        height: sheet ? Math.min(over.top, box.bottom) - box.top : box.height,
        frame: box.width,
        root: box.height,
        game: offsetBy(root.querySelector('iframe')?.getBoundingClientRect() ?? box, box),
      });
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    observer?.observe(root);
    if (panel) observer?.observe(panel);
    window.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [root, panel]);
  const moveTo = (clientX: number) => {
    const box = layer.current?.getBoundingClientRect();
    const width = visible?.width ?? box?.width ?? 0;
    if (!box || width <= 0) return;
    setSplit(clamp(((clientX - box.left) / width) * 100));
  };
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragging.current) moveTo(event.clientX);
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    dragging.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 10 : 2;
    const next =
      event.key === 'ArrowLeft'
        ? split - step
        : event.key === 'ArrowRight'
          ? split + step
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 100
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setSplit(clamp(next));
  };
  // Divider position in px from the frame's left edge, or a percentage before the first measurement.
  const x = visible ? `${(split / 100) * visible.width}px` : `${split}%`;
  const cut = (split / 100) * (visible?.width ?? 0);
  /* The picture is of the game alone, which may leave a part of the root free, as for the chat. */
  const game = isBoard ? visible?.game : undefined;
  const right = game && Math.max(0, game.right - cut);
  const below = game && Math.max(0, game.bottom - visible!.height);
  const end = visible ? `${visible.root - visible.height}px` : '0px';
  return createPortal(
    <div
      className={isBoard ? 'dev-compare is-board' : 'dev-compare'}
      ref={layer}
      aria-label="Before and after compare"
      style={isBoard ? ({ '--split-x': x, '--split-end': end } as CSSProperties) : undefined}
    >
      <img
        className="dev-compare-before"
        src={before}
        alt=""
        style={
          game
            ? {
                ...{ left: game.x, top: game.y, width: game.width, height: game.height },
                clipPath: `inset(0 ${right}px ${below}px 0)`,
              }
            : { clipPath: `inset(0 calc(100% - ${x}) 0 0)` }
        }
      />
      <span className="dev-compare-line" aria-hidden="true" style={{ left: x }} />
      <GlassOrb
        className="dev-compare-handle"
        role="slider"
        aria-label="Drag to compare"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(split)}
        style={{ left: x, top: visible ? `${visible.height / 2}px` : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
        </svg>
      </GlassOrb>
      <GlassTag className="dev-compare-tag is-saved">SAVED</GlassTag>
      <GlassTag
        className="dev-compare-tag is-now"
        style={visible && !isBoard ? { right: `${visible.frame - visible.width + 12}px` } : undefined}
      >
        NOW
      </GlassTag>
    </div>,
    root,
  );
}

/** A box within another. */
const offsetBy = ({ x, y, width, height }: DOMRect, from: DOMRect) =>
  DOMRect.fromRect({ x: x - from.x, y: y - from.y, width, height });

function clamp(value: number) {
  return Math.max(0, Math.min(100, value));
}
