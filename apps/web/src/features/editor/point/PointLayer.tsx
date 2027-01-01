import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import '../../../components/glass/glass-editor-canvas.css';

import { stepCursor, type NormalizedPoint } from '../canvas';
import { useThingBox, type PagePoint } from '../canvas-view';
import { useEditorShell } from '../shell';
import { boxStyle } from '../tools/CanvasTools';
import { usePlacedThings, type CanvasThings } from '../tools/placed-things';
import { usePress, type Press } from '../tools/press';
import { pointAt, pointBox, type PointCanvas } from './resolve';
import { pointArea, stopPointing, togglePoint, usePointing, type Point } from './point-store';

/**
 * Pointing in the running game from its chat (#4467): while the orb is on, a tap marks a thing or a spot and a box marks
 * the things in it, by finger, mouse, or the arrows and Enter. The game stands still; nothing is selected or changed.
 */
export function PointLayer() {
  const { editor, size } = useEditorShell();
  const { arena, compareRoot: stage, frame } = editor;
  const things = usePlacedThings();
  const { on, points, area } = usePointing();
  const [box, setBox] = useState<{ from: PagePoint; to: PagePoint }>();
  const [cursor, setCursor] = useState<NormalizedPoint>({ x: 0.5, y: 0.5 });
  const [byKeys, setByKeys] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const canvas = things.map ? 'scene' : arena?.active ? 'arena' : 'level';
  const on_ = (): PointCanvas | undefined => (stage ? { stage, size, things, canvas } : undefined);
  const begin = (at: PagePoint): Press => ({
    tap: () => {
      const where = on_();
      if (where) void pointAt(where, frame, at).then((point) => point && togglePoint(point));
    },
    drag: () => ({
      move: (to) => setBox({ from: at, to }),
      end(to) {
        setBox(undefined);
        const where = on_();
        if (!where) return;
        const { points: inside, area: drawn } = pointBox(where, at, to);
        pointArea(inside, drawn);
      },
      cancel: () => setBox(undefined),
    }),
  });
  const press = usePress(begin);
  useEffect(() => {
    if (!on) return;
    surface.current?.focus({ preventScroll: true });
    const escape = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && stopPointing();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [on]);
  /* Leaving the page lets the game go on. */
  useEffect(() => () => stopPointing(), []);
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && stage) {
      const { left, top, width, height } = stage.getBoundingClientRect();
      begin({ x: left + cursor.x * width, y: top + cursor.y * height }).tap?.();
    } else {
      const moved = stepCursor(cursor, event.key);
      if (!moved) return;
      setCursor(moved);
    }
    event.preventDefault();
    event.stopPropagation();
  };
  if (!on && !points.length) return null;
  return (
    <div className="ogm-board cat ev-canvas ev-point">
      {on ? (
        <div
          ref={surface}
          className="surface"
          role="application"
          aria-label="Point in the game"
          tabIndex={0}
          onKeyDown={key}
          onFocus={() => setByKeys(document.documentElement.dataset.focusInput !== 'pointer')}
          onBlur={() => setByKeys(false)}
          {...press}
        />
      ) : null}
      {box ? <div className="framed" style={boxStyle(box, stage)} /> : null}
      {area && stage ? <div className="framed" style={areaStyle(area.screen, stage)} /> : null}
      {points.map((point, index) => (
        <Mark key={index} point={point} mark={area ? undefined : index + 1} things={things} stage={stage} />
      ))}
      {on && byKeys ? (
        <div className="cursor" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }} />
      ) : null}
    </div>
  );
}

function areaStyle([x0, y0, x1, y1]: readonly number[], stage: HTMLElement) {
  const { width, height } = stage.getBoundingClientRect();
  return {
    left: Math.min(x0!, x1!) * width,
    top: Math.min(y0!, y1!) * height,
    width: Math.abs(x1! - x0!) * width,
    height: Math.abs(y1! - y0!) * height,
  };
}

/** A ring round a pointed thing with its number, as the board's `numbered` draws it; a spot is a dot. */
function Mark({
  point,
  mark,
  things,
  stage,
}: {
  point: Point;
  mark?: number;
  things: CanvasThings;
  stage: HTMLElement | null | undefined;
}) {
  const id = 'id' in point ? point.id : undefined;
  const followed = useThingBox(things.map ? undefined : id);
  const box = things.map && id !== undefined ? things.map.box(id) : followed;
  const badge = mark === undefined ? null : <span className="mark point-mark">{mark}</span>;
  if ('spot' in point) {
    const { width = 0, height = 0 } = stage?.getBoundingClientRect() ?? {};
    const [x, y] = point.screen;
    return (
      <div className="ent point-spot" style={{ left: x * width, top: y * height }}>
        {badge}
      </div>
    );
  }
  return box ? (
    <div className="ent" style={box}>
      <div className="selring" />
      {badge}
    </div>
  ) : null;
}
