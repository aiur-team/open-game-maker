import { DPAD_ARM_PATH, DPAD_ARMS, DPAD_SIZE } from '@gm/host';
import type { GameManifest } from '@ogm/contracts/browser';
import { actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

import { GlassMenu, GlassMenuItem, GlassOrb } from '../../../components/glass';
import { DesignInspector } from './DesignInspector';
import {
  addPreset,
  baseSize,
  canAdd,
  canBecome,
  canBecomeDpad,
  controlNames,
  editControl,
  moveControl,
  moveGroup,
  removeControl,
  zoneFrom,
  type Design,
  type DesignControl,
  type Frame,
  type PresetKind,
  type Zone,
} from './design-model';
import '../controller-editor.css';
import './controller-designer.css';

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
  { kind: 'single', label: 'Single', hint: 'One button, joystick or D-pad' },
  { kind: 'diamond', label: 'Diamond', hint: 'Set of four in a diamond' },
  { kind: 'gamecube', label: 'GameCube', hint: 'Set of four, one larger' },
];

/**
 * The controller designer on the in-game Controls page (core #3402, approved as the round-5 mock). The Edit row above
 * picks what the canvas starts from. The + at the canvas's bottom right opens the three sets as icons; a chosen set
 * lands in the middle to move and set up. Every placed button and stick is listed below the canvas; tap one there or
 * on the canvas for its settings. Each change is saved once it lands (a drag when the finger lifts).
 */
/* A drag's moves stay on the canvas when it ends or is cancelled; a fresh design object makes the save effect store them. */
const dragged = (now: Gesture) => now.kind === 'group' || (now.kind === 'control' && now.moving);

export function ControllerDesigner({
  inputs,
  seed,
  frame,
  onSave,
  hidden,
}: {
  inputs: GameManifest['inputs'];
  /** The design the canvas starts from; a new Edit choice remounts the designer with its own. */
  seed: Design;
  frame: Frame;
  onSave(design: Design): void;
  /** On-screen controls set to Hide: the designer stays mounted, so its work comes back with Show. */
  hidden?: boolean;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>(undefined);
  const [design, setDesign] = useState<Design>(seed);
  /* Save each change except the moves of a drag in progress; the drag saves when the finger lifts. */
  const saved = useRef(seed);
  useEffect(() => {
    if (gesture.current || saved.current === design) return;
    saved.current = design;
    onSave(design);
  });
  const [selected, setSelected] = useState<string>();
  const [markRequest, setMarking] = useState(false);
  const [draft, setDraft] = useState<Zone>();
  const [adding, setAdding] = useState(false);
  const addArea = useRef<HTMLDivElement>(null);
  /* Closing the sets hands focus back to the +, so a keyboard or screen reader stays where it was. */
  const closeAdd = () => {
    setAdding(false);
    addArea.current?.querySelector<HTMLButtonElement>('button[aria-expanded]')?.focus();
  };
  const control = design.controls.find((item) => item.id === selected);
  const names = controlNames(design);
  /* Marking only lasts while the selected control is still a floating joystick. */
  const marking = markRequest && control?.type === 'stick' && !!control.float;

  const fraction = (clientX: number, clientY: number): Point | undefined => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box) return undefined;
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
  };
  const select = (id: string | undefined) => {
    setSelected(id);
    setMarking(false);
  };
  /* A new control lands in the middle of the screen, selected, ready to move and set up. */
  const add = (kind: PresetKind) => {
    const next = addPreset(design, kind, 0.5, 0.5, frame);
    setDesign(next);
    select(next.controls[design.controls.length]?.id);
    closeAdd();
  };

  const canvasDown = (event: PointerEvent<HTMLDivElement>) => {
    const point = fraction(event.clientX, event.clientY);
    /* One finger drives the canvas at a time; a second touch never takes over the first one's drag. */
    if (!point || gesture.current) return;
    setAdding(false);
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
    if (dragged(now)) setDesign((current) => ({ ...current }));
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
    const now = gesture.current;
    if (now?.pointer !== event.pointerId) return;
    gesture.current = undefined;
    if (dragged(now)) setDesign((current) => ({ ...current }));
    setDraft(undefined);
  };

  const ratio = frame.width / frame.height;
  const usedActions = new Set(design.controls.flatMap((item) => (item.action ? [item.action] : [])));
  return (
    <div className="ogm-controller-editor ogm-designer" hidden={hidden}>
      <div className="ogm-design-stage" style={{ '--ratio': ratio } as CSSProperties}>
        <div
          ref={canvas}
          className="ogm-design-canvas"
          data-marking={marking || undefined}
          style={{ aspectRatio: `${frame.width} / ${frame.height}`, '--frame': frame.width } as CSSProperties}
          onPointerDown={canvasDown}
          onPointerMove={canvasMove}
          onPointerUp={canvasUp}
          onPointerCancel={canvasCancel}
          role="application"
          aria-label="Controller preview: tap a control to edit it, drag to move it"
        >
          {design.controls.map(
            (item) =>
              item.float &&
              item.zone && (
                <span
                  key={`zone-${item.id}`}
                  role="img"
                  aria-label="Floating area"
                  className="ogm-design-zone"
                  style={zoneStyle(item.zone)}
                />
              ),
          )}
          {draft && <span className="ogm-design-zone" data-draft style={zoneStyle(draft)} />}
          {design.controls.map((item) => (
            <PlacedControl key={item.id} item={item} selected={item.id === selected} />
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
        <div
          ref={addArea}
          className="ogm-design-add"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && adding) {
              event.stopPropagation();
              closeAdd();
            }
          }}
        >
          <GlassOrb aria-label="Add a control" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="ogm-design-plus">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </GlassOrb>
          {adding && (
            <GlassMenu label="Add a control" layout="list" className="ogm-design-add-menu">
              {PRESETS.map(({ kind, label, hint }) => (
                <GlassOrb
                  key={kind}
                  size="sm"
                  aria-label={`${label}: ${hint}`}
                  disabled={!canAdd(design, kind)}
                  onClick={() => add(kind)}
                >
                  <svg viewBox="0 0 32 24" aria-hidden="true">
                    {PRESET_GLYPHS[kind]}
                  </svg>
                </GlassOrb>
              ))}
            </GlassMenu>
          )}
        </div>
      </div>
      {design.controls.length > 0 && (
        <GlassMenu label="Placed controls" layout="list" className="ogm-design-list">
          {design.controls.map((item) => (
            <GlassMenuItem
              key={item.id}
              aria-pressed={item.id === selected}
              onClick={() => select(item.id === selected ? undefined : item.id)}
            >
              <span className="ogm-design-list-mark" data-type={item.type} aria-hidden="true">
                {item.icon && <span dangerouslySetInnerHTML={{ __html: TOUCH_ICON_SVG[item.icon] }} />}
              </span>
              <span>{names.get(item.id)}</span>
              {item.action && <span className="ogm-design-list-value">{actionLabel(item.action)}</span>}
            </GlassMenuItem>
          ))}
        </GlassMenu>
      )}
      {control && (
        <DesignInspector
          inputs={inputs}
          control={control}
          marking={marking}
          canBe={(type) => (type === 'dpad' ? canBecomeDpad(design, control.id) : canBecome(design, control.id, type))}
          takenActions={new Set([...usedActions].filter((action) => action !== control.action))}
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

/** One control on the canvas, drawn as play draws it. */
function PlacedControl({ item, selected }: { item: DesignControl; selected: boolean }) {
  return (
    <span
      role="img"
      className="ogm-design-control"
      data-design-id={item.id}
      data-type={item.type}
      data-dpad={item.dpad || undefined}
      data-float={item.float || undefined}
      data-selected={selected || undefined}
      aria-label={`${item.dpad ? 'D-pad' : item.type === 'stick' ? 'Joystick' : 'Button'}${item.action ? `, ${actionLabel(item.action)}` : ''}`}
      style={
        {
          left: `${item.x * 100}%`,
          top: `${item.y * 100}%`,
          '--d': baseSize(item) * item.size,
        } as CSSProperties
      }
    >
      {item.dpad ? (
        <svg className="ogm-design-dpad" viewBox={`0 0 ${DPAD_SIZE} ${DPAD_SIZE}`} aria-hidden="true">
          {DPAD_ARMS.map((arm) => (
            <path key={arm} d={DPAD_ARM_PATH} transform={arm} />
          ))}
        </svg>
      ) : (
        item.type === 'stick' && <span className="ogm-design-knob" />
      )}
      {item.icon && (
        <span className="ogm-design-icon" dangerouslySetInnerHTML={{ __html: TOUCH_ICON_SVG[item.icon] }} />
      )}
    </span>
  );
}

const zoneStyle = (zone: Zone): CSSProperties => ({
  left: `${zone.x * 100}%`,
  top: `${zone.y * 100}%`,
  width: `${zone.width * 100}%`,
  height: `${zone.height * 100}%`,
});

/* The canvas follows the phone's shape live, so turning it mid-edit redraws the preview in the new orientation. */
export function useViewport(): Frame {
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
