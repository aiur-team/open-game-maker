import { useCallback, useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPane } from '../../components/glass';
import { preserveButtonEnter } from '../../lib/input/focus';
import { openThreadPointing } from '../executor-thread/thread';
import { describePoint, pointLabel, pointTarget } from './point';

function visibleRect(element: Element): DOMRect | undefined {
  if (!element.isConnected) return;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  if (rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth) return rect;
}

export function PointOverlay({ onClose }: { onClose(restoreFocus: boolean): void }) {
  const overlay = useRef<HTMLDivElement>(null);
  const attempt = useRef<AbortController | null>(null);
  const [selected, setSelected] = useState<ReturnType<typeof pointTarget> & { rect: DOMRect; locked: boolean }>();
  const selectedElement = selected?.element;
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => {
    attempt.current?.abort();
    onClose(true);
  }, [onClose]);
  useEffect(() => () => attempt.current?.abort(), []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [cancel]);
  useEffect(() => {
    if (!selectedElement) return;
    const refresh = () => {
      const rect = visibleRect(selectedElement);
      setSelected((current) => {
        if (current?.element !== selectedElement) return current;
        return rect ? { ...current, rect } : undefined;
      });
    };
    window.addEventListener('scroll', refresh, { capture: true, passive: true });
    window.addEventListener('resize', refresh);
    return () => {
      window.removeEventListener('scroll', refresh, true);
      window.removeEventListener('resize', refresh);
    };
  }, [selectedElement]);
  const select = (x: number, y: number, locked: boolean) => {
    if (attempt.current) return;
    const target = document.elementsFromPoint(x, y).find((element) => !overlay.current?.contains(element));
    if (!target || target === document.body || target === document.documentElement) return;
    const point = pointTarget(target);
    const rect = visibleRect(point.element);
    setSelected(rect ? { ...point, rect, locked } : undefined);
  };
  const rect = selected?.rect;
  const label = selected && pointLabel(selected.element);
  const labelOnRight = rect && rect.left + rect.right > window.innerWidth;
  const labelInset = rect ? Math.max(8, labelOnRight ? window.innerWidth - rect.right : rect.left) : 0;
  const labelAbove = rect && rect.top >= 32;
  return (
    <div
      ref={overlay}
      className="executor-point-overlay"
      data-gm-overlay-allowed
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) select(event.clientX, event.clientY, true);
      }}
      onPointerMove={(event) => {
        if (!selected?.locked && event.pointerType === 'mouse' && event.target === event.currentTarget)
          select(event.clientX, event.clientY, false);
      }}
    >
      {rect && selected ? (
        <div
          className="executor-point-outline"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        >
          <span
            style={{
              left: labelOnRight ? undefined : labelInset,
              right: labelOnRight ? labelInset : undefined,
              maxWidth: `calc(100vw - ${labelInset + 8}px)`,
              bottom: labelAbove ? window.innerHeight - rect.top + 4 : undefined,
              top: labelAbove ? undefined : Math.min(rect.bottom + 4, window.innerHeight - 32),
            }}
          >
            {selected.component}
            {label ? ` · ${label}` : ''}
          </span>
        </div>
      ) : null}
      <GlassPane strong className="executor-chat-bar" onKeyDown={preserveButtonEnter}>
        <GlassOrb aria-label="Cancel pointing" onClick={cancel} autoFocus>
          <Icon name="close" />
        </GlassOrb>
        <div className="executor-point-name">
          <strong>{selected?.component}</strong>
          <small>{label}</small>
        </div>
        <GlassOrb
          tone="info"
          aria-label="Comment on this"
          disabled={!selected || busy}
          onClick={() => {
            if (!selected || attempt.current) return;
            if (!visibleRect(selected.element)) {
              setSelected(undefined);
              return;
            }
            const controller = new AbortController();
            attempt.current = controller;
            setBusy(true);
            void describePoint(selected.element, selected.component, overlay.current, controller.signal)
              .then((pointed) => {
                if (controller.signal.aborted) return;
                onClose(false);
                openThreadPointing(pointed);
              })
              .finally(() => {
                attempt.current = null;
                if (!controller.signal.aborted) setBusy(false);
              });
          }}
        >
          <Icon name="check" />
        </GlassOrb>
      </GlassPane>
    </div>
  );
}
