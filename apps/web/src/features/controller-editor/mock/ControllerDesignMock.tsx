import type { GameManifest } from '@ogm/contracts/browser';
import { actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

import { GlassButton } from '../../../components/glass';
import { DesignInspector } from './DesignInspector';
import {
  addPreset,
  BASE,
  editControl,
  EMPTY_DESIGN,
  moveControl,
  moveGroup,
  removeControl,
  zoneFrom,
  type Design,
  type Frame,
  type PresetKind,
  type Zone,
} from './design-model';
import '../controller-editor.css';
import './controller-design-mock.css';

type Point = { x: number; y: number };
type Gesture = { pointer: number } & (
  | { kind: 'control'; id: string; start: Point; moving: boolean }
  | { kind: 'group'; id: string }
  | { kind: 'zone'; from: Point; zone: Zone }
  | { kind: 'canvas' }
);

/* Pixels a press travels before it becomes a move; a press that stays put selects the control on release. */
const SLOP = 6;

const PRESET_GLYPHS: Record<PresetKind, ReactNode> = {
  single: <circle cx="16" cy="12" r="6" />,
  diamond: (
    <>
      <circle cx="16" cy="5" r="3.4" />
      <circle cx="23" cy="12" r="3.4" />
      <circle cx="16" cy="19" r="3.4" />
      <circle cx="9" cy="12" r="3.4" />
    </>
  ),
  gamecube: (
    <>
      <circle cx="16" cy="13" r="5.5" />
      <circle cx="8.5" cy="18" r="2.8" />
      <circle cx="24" cy="11" r="2.8" />
      <circle cx="14.5" cy="4.5" r="2.8" />
    </>
  ),
};
const PRESETS: { kind: PresetKind; label: string; hint: string }[] = [
  { kind: 'single', label: 'Single', hint: 'One button or joystick' },
  { kind: 'diamond', label: 'Diamond', hint: 'Set of four in a diamond' },
  { kind: 'gamecube', label: 'GameCube', hint: 'Set of four, one larger' },
];

/**
 * Round-4 clickable mock of the controller designer (core #3402), behind a dev flag in the real Controls editor: drag a
 * preset onto the empty canvas, tap a control for its settings, hold and drag to move it, move a set of four by its
 * centre handle, and mark where a floating joystick can appear. Simulated: the canvas is drawn here, not by the host
 * overlay, and the design is neither saved nor played.
 */
export function ControllerDesignMock({ inputs }: { inputs: GameManifest['inputs'] }) {
  const frame = useViewport();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>(undefined);
  const tile = useRef<{ pointer: number; x: number; y: number }>(undefined);
  const [design, setDesign] = useState<Design>(EMPTY_DESIGN);
  const [selected, setSelected] = useState<string>();
  const [markRequest, setMarking] = useState(false);
  const [draft, setDraft] = useState<Zone>();
  const [ghost, setGhost] = useState<{ kind: PresetKind; x: number; y: number }>();
  const control = design.controls.find((item) => item.id === selected);
  /* Marking only lasts while the selected control is still a floating joystick. */
  const marking = markRequest && control?.type === 'stick' && !!control.float;

  const fraction = (clientX: number, clientY: number): Point | undefined => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box) return undefined;
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
  };
  const inside = (point: Point | undefined): point is Point =>
    !!point && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
  const select = (id: string | undefined) => {
    setSelected(id);
    setMarking(false);
  };
  const add = (kind: PresetKind, at: Point) => {
    const next = addPreset(design, kind, at.x, at.y, frame);
    setDesign(next);
    setSelected(next.controls[design.controls.length]?.id);
    setMarking(false);
  };

  /* Presets: drag a tile onto the canvas; a tap (or Enter) drops it in the middle instead. */
  const tileDown = (kind: PresetKind) => (event: PointerEvent<HTMLButtonElement>) => {
    if (tile.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    tile.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    setGhost({ kind, x: event.clientX, y: event.clientY });
  };
  const tileMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (tile.current?.pointer !== event.pointerId) return;
    setGhost((current) => current && { ...current, x: event.clientX, y: event.clientY });
  };
  const tileCancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (tile.current?.pointer !== event.pointerId) return;
    tile.current = undefined;
    setGhost(undefined);
  };
  const tileUp = (kind: PresetKind) => (event: PointerEvent<HTMLButtonElement>) => {
    const start = tile.current;
    if (start?.pointer !== event.pointerId) return;
    tile.current = undefined;
    setGhost(undefined);
    const dropped = fraction(event.clientX, event.clientY);
    if (inside(dropped)) add(kind, dropped);
    else if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < SLOP) add(kind, { x: 0.5, y: 0.55 });
  };

  const canvasDown = (event: PointerEvent<HTMLDivElement>) => {
    const point = fraction(event.clientX, event.clientY);
    /* One finger drives the canvas at a time; a second touch never takes over the first one's drag. */
    if (!point || gesture.current) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-design-id], [data-design-group]');
    const pointer = event.pointerId;
    event.currentTarget.setPointerCapture(pointer);
    if (marking) {
      gesture.current = { pointer, kind: 'zone', from: point, zone: zoneFrom(point, point) };
      setDraft(gesture.current.zone);
    } else if (target?.dataset.designGroup)
      gesture.current = { pointer, kind: 'group', id: target.dataset.designGroup };
    else if (target?.dataset.designId)
      gesture.current = { pointer, kind: 'control', id: target.dataset.designId, start: point, moving: false };
    else gesture.current = { pointer, kind: 'canvas' };
  };
  const canvasMove = (event: PointerEvent<HTMLDivElement>) => {
    const now = gesture.current;
    const point = fraction(event.clientX, event.clientY);
    if (!now || now.pointer !== event.pointerId || !point) return;
    if (now.kind === 'zone') {
      now.zone = zoneFrom(now.from, point);
      setDraft(now.zone);
    }
    if (now.kind === 'group') setDesign((current) => moveGroup(current, now.id, point.x, point.y));
    if (now.kind === 'control') {
      const box = canvas.current!.getBoundingClientRect();
      now.moving ||= Math.hypot((point.x - now.start.x) * box.width, (point.y - now.start.y) * box.height) > SLOP;
      if (now.moving) setDesign((current) => moveControl(current, now.id, point.x, point.y));
    }
  };
  const canvasUp = (event: PointerEvent<HTMLDivElement>) => {
    const now = gesture.current;
    if (now?.pointer !== event.pointerId) return;
    gesture.current = undefined;
    if (now.kind === 'zone') {
      const { zone } = now;
      if (zone.width > 0.05 && zone.height > 0.05 && selected)
        setDesign((current) => editControl(current, selected, { zone }));
      setDraft(undefined);
      setMarking(false);
    } else if (now.kind === 'control' && !now.moving) select(now.id);
    else if (now.kind === 'canvas') select(undefined);
  };
  const canvasCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointer !== event.pointerId) return;
    gesture.current = undefined;
    setDraft(undefined);
  };

  const ratio = frame.width / frame.height;
  return (
    <div ref={root} className="ogm-controller-editor ogm-design-mock">
      <div className="ogm-design-presets" role="group" aria-label="Add a control">
        {PRESETS.map(({ kind, label, hint }) => (
          <GlassButton
            key={kind}
            size="sm"
            aria-label={`Add ${label}: ${hint}`}
            className="ogm-design-preset"
            onPointerDown={tileDown(kind)}
            onPointerMove={tileMove}
            onPointerUp={tileUp(kind)}
            onPointerCancel={tileCancel}
            onClick={(event) => event.detail === 0 && add(kind, { x: 0.5, y: 0.55 })}
          >
            <svg viewBox="0 0 32 24" aria-hidden="true">
              {PRESET_GLYPHS[kind]}
            </svg>
            <span>{label}</span>
          </GlassButton>
        ))}
      </div>
      <div
        ref={canvas}
        className="ogm-design-canvas"
        data-marking={marking || undefined}
        style={{ aspectRatio: `${frame.width} / ${frame.height}`, '--ratio': ratio } as CSSProperties}
        onPointerDown={canvasDown}
        onPointerMove={canvasMove}
        onPointerUp={canvasUp}
        onPointerCancel={canvasCancel}
        role="application"
        aria-label="Controller preview: drop presets here, tap a control to edit it, drag to move it"
      >
        {design.controls.length === 0 && <p className="ogm-design-empty">Drag a control here</p>}
        {design.controls.map(
          (item) =>
            item.float &&
            item.zone && (
              <span key={`zone-${item.id}`} className="ogm-design-zone" style={zoneStyle(item.zone)}>
                Floats here
              </span>
            ),
        )}
        {draft && <span className="ogm-design-zone" data-draft style={zoneStyle(draft)} />}
        {design.controls.map((item) => (
          <span
            key={item.id}
            role="img"
            className="ogm-design-control"
            data-design-id={item.id}
            data-type={item.type}
            data-float={item.float || undefined}
            data-selected={item.id === selected || undefined}
            aria-label={`${item.type === 'stick' ? 'Joystick' : 'Button'}${item.action ? `, ${actionLabel(item.action)}` : ''}`}
            style={
              {
                left: `${item.x * 100}%`,
                top: `${item.y * 100}%`,
                '--d': BASE[item.type] * item.size,
              } as CSSProperties
            }
          >
            {item.type === 'stick' && <span className="ogm-design-knob" />}
            {item.icon && (
              <span className="ogm-design-icon" dangerouslySetInnerHTML={{ __html: TOUCH_ICON_SVG[item.icon] }} />
            )}
          </span>
        ))}
        {design.groups.map((group) => (
          <span
            key={group.id}
            role="img"
            className="ogm-design-handle"
            data-design-group={group.id}
            aria-label="Move set"
            style={{ left: `${group.x * 100}%`, top: `${group.y * 100}%` }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
            </svg>
          </span>
        ))}
      </div>
      {ghost && root.current && (
        <svg
          className="ogm-design-ghost"
          viewBox="0 0 32 24"
          aria-hidden="true"
          style={{
            left: ghost.x - root.current.getBoundingClientRect().left,
            top: ghost.y - root.current.getBoundingClientRect().top,
          }}
        >
          {PRESET_GLYPHS[ghost.kind]}
        </svg>
      )}
      {control && (
        <DesignInspector
          inputs={inputs}
          control={control}
          marking={marking}
          onEdit={(patch) => setDesign((current) => editControl(current, control.id, patch))}
          onMarkArea={() => setMarking(true)}
          onRemove={() => {
            setDesign((current) => removeControl(current, control.id));
            select(undefined);
          }}
        />
      )}
    </div>
  );
}

const zoneStyle = (zone: Zone): CSSProperties => ({
  left: `${zone.x * 100}%`,
  top: `${zone.y * 100}%`,
  width: `${zone.width * 100}%`,
  height: `${zone.height * 100}%`,
});

/* The canvas follows the phone's shape live, so turning it mid-edit redraws the preview in the new orientation. */
function useViewport(): Frame {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [frame, setFrame] = useState<Frame>(read);
  useEffect(() => {
    const update = () => setFrame(read());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return frame;
}
