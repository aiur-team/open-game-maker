import { TouchOverlay } from '@gm/host';
import type { GameManifest } from '@ogm/contracts/browser';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { applyAdjust, controlAt, controlElements, DEFAULT_ADJUST, type Adjust, type ControlId } from './layout';
import type { ControlSet } from './presets';

type Zone = { side: 'left' | 'right'; width: number; height: number };
type Box = { left: number; top: number; width: number; height: number };
const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-4, 0],
  ArrowRight: [4, 0],
  ArrowUp: [0, -4],
  ArrowDown: [0, 4],
};

/** Where floating sticks can land: half by half of the screen from their lower corner unless the set says otherwise. */
function floatZones(set: ControlSet | undefined, buttonsFloat: boolean): Zone[] {
  if (!set) return [];
  const zones: Zone[] = [];
  const half = { width: 0.5, height: 0.5 };
  if (set.layout !== 'dpad' && set.layout !== 'tap' && set.stick && set.stickMode !== 'fixed')
    zones.push({ side: 'left', ...(set.stickZone ?? half) });
  if (set.secondStick && set.secondStickMode === 'floating')
    zones.push({ side: 'right', ...(set.secondStickZone ?? half) });
  else if (buttonsFloat && set.buttons.length) zones.push({ side: 'right', ...half });
  return zones;
}

/**
 * The game's controls as the host draws them in play, on a phone-sized frame scaled to fit, with an edit layer on top:
 * tap a control to select it, drag it to move it, and arrow keys nudge the selected one.
 */
export function ControllerStage({
  inputs,
  frame,
  backdrop,
  adjust,
  selected,
  buttonsFloat,
  onSelect,
  onMove,
}: {
  inputs: GameManifest['inputs'];
  frame: { width: number; height: number };
  /** A still of the game behind the controls. */
  backdrop?: string;
  adjust: Readonly<Record<string, Adjust>>;
  selected?: ControlId;
  buttonsFloat: boolean;
  onSelect(id: ControlId | undefined): void;
  onMove(id: ControlId, offset: Adjust['offset']): void;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: ControlId; x: number; y: number; from: Adjust['offset'] }>(undefined);
  const [scale, setScale] = useState(1);
  const [ring, setRing] = useState<Box>();

  /* A layout effect declared first, so a new set is drawn before the editor's moves and sizes are applied to it. */
  useLayoutEffect(() => {
    if (!layer.current) return;
    const overlay = new TouchOverlay({
      layer: layer.current,
      inputs,
      touch: 'stick',
      playerIndex: 0,
      coarsePointer: () => true,
      onFrame: () => undefined,
    });
    overlay.setOnScreenControls('show');
    return () => overlay.dispose();
  }, [inputs]);

  useLayoutEffect(() => {
    const box = outer.current;
    if (!box) return;
    const fit = () => box.clientWidth && setScale(box.clientWidth / frame.width);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [frame.width]);

  useLayoutEffect(() => {
    if (!layer.current) return;
    const controls = controlElements(layer.current);
    for (const [id, element] of controls) applyAdjust(element, adjust[id] ?? DEFAULT_ADJUST);
    const element = selected && controls.get(selected);
    const origin = layer.current.getBoundingClientRect();
    const box = element?.getBoundingClientRect();
    setRing(
      box && {
        left: (box.left - origin.left) / scale,
        top: (box.top - origin.top) / scale,
        width: box.width / scale,
        height: box.height / scale,
      },
    );
  }, [inputs, adjust, selected, scale]);

  const controls = () => (layer.current ? controlElements(layer.current) : new Map<ControlId, HTMLElement>());
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current || !event.isPrimary) return;
    const id = controlAt(controls(), event.clientX, event.clientY);
    onSelect(id);
    if (!id) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, x: event.clientX, y: event.clientY, from: (adjust[id] ?? DEFAULT_ADJUST).offset };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    onMove(start.id, {
      x: start.from.x + (event.clientX - start.x) / scale,
      y: start.from.y + (event.clientY - start.y) / scale,
    });
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = NUDGE[event.key];
    if (!step || !selected) return;
    event.preventDefault();
    const { offset } = adjust[selected] ?? DEFAULT_ADJUST;
    onMove(selected, { x: offset.x + step[0], y: offset.y + step[1] });
  };

  const set = inputs.controls?.gameplay;
  return (
    <div
      ref={outer}
      className="ogm-controller-stage"
      style={{
        aspectRatio: `${frame.width} / ${frame.height}`,
        width: `min(100%, calc(56svh * ${frame.width / frame.height}))`,
        backgroundImage: backdrop ? `url(${JSON.stringify(backdrop)})` : undefined,
      }}
      data-orientation={frame.width > frame.height ? 'landscape' : 'portrait'}
    >
      <div className="ogm-controller-frame" style={{ width: frame.width, height: frame.height, scale: String(scale) }}>
        <div ref={layer} />
        {floatZones(set, buttonsFloat).map((zone) => (
          <span
            key={zone.side}
            className="ogm-controller-zone"
            data-side={zone.side}
            style={{ width: `${zone.width * 100}%`, height: `${zone.height * 100}%` }}
          />
        ))}
        {ring && <span className="ogm-controller-ring" style={ring} />}
        <div
          className="ogm-controller-edit"
          role="application"
          aria-label="Controller layout"
          tabIndex={0}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drag.current = undefined)}
          onPointerCancel={() => (drag.current = undefined)}
          onKeyDown={nudge}
        />
      </div>
    </div>
  );
}
