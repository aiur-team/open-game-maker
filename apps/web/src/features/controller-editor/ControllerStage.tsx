import { TouchOverlay } from '@gm/host';
import type { ControllerLayout, ControlPlace, GameManifest } from '@ogm/contracts/browser';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import { centreOf, controlAt, controlElements, moveBy, shapeOf, type ControlId } from './layout';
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
function floatZones(set: ControlSet | undefined): Zone[] {
  if (!set) return [];
  const zones: Zone[] = [];
  const half = { width: 0.5, height: 0.5 };
  if (set.layout !== 'dpad' && set.layout !== 'tap' && set.stick && set.stickMode !== 'fixed')
    zones.push({ side: 'left', ...(set.stickZone ?? half) });
  if (set.secondStick && set.secondStickMode === 'floating')
    zones.push({ side: 'right', ...(set.secondStickZone ?? half) });
  return zones;
}

/**
 * The game's controls drawn by the host overlay exactly as in play, with the layout applied, on a phone-sized frame
 * scaled to fit. An edit layer on top selects a control on tap, places it anywhere on drag, and arrow keys nudge it.
 */
export function ControllerStage({
  inputs,
  layout,
  layer,
  frame,
  backdrop,
  selected,
  onSelect,
  onPlace,
}: {
  inputs: GameManifest['inputs'];
  layout: ControllerLayout | undefined;
  /** The overlay's layer, where the editor measures where a control sits now. */
  layer: RefObject<HTMLDivElement | null>;
  frame: { width: number; height: number };
  /** A still of the game behind the controls. */
  backdrop?: string;
  selected?: ControlId;
  onSelect(id: ControlId | undefined): void;
  onPlace(id: ControlId, place: ControlPlace): void;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const overlay = useRef<TouchOverlay>(undefined);
  const drag = useRef<{ id: ControlId; pointer: number; x: number; y: number; from: { x: number; y: number } }>(
    undefined,
  );
  const [scale, setScale] = useState(1);
  const [ring, setRing] = useState<Box>();
  const shape = shapeOf(frame);

  /* Layout effects in draw order: the overlay, then the layout on it, then the ring around what it drew. */
  useLayoutEffect(() => {
    if (!layer.current) return;
    const drawn = new TouchOverlay({
      layer: layer.current,
      inputs,
      touch: 'stick',
      playerIndex: 0,
      coarsePointer: () => true,
      onFrame: () => undefined,
    });
    drawn.setOnScreenControls('show');
    overlay.current = drawn;
    return () => drawn.dispose();
  }, [inputs, layer]);

  /* Also on a new overlay, which starts without a layout. */
  useLayoutEffect(() => overlay.current?.setControllerLayout(layout), [inputs, layout]);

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
    const element = selected && controlElements(layer.current).get(selected);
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
  }, [inputs, layer, layout, selected, scale]);

  const sizeOf = (id: ControlId) => layout?.[shape]?.[id]?.size;
  const place = (id: ControlId, at: { x: number; y: number }) => {
    const size = sizeOf(id);
    onPlace(id, size === undefined ? at : { ...at, size });
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current || !event.isPrimary || !layer.current) return;
    const controls = controlElements(layer.current);
    const id = controlAt(controls, event.clientX, event.clientY);
    onSelect(id);
    if (!id) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      from: centreOf(layer.current, controls.get(id)!),
    };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId || !layer.current) return;
    const box = layer.current.getBoundingClientRect();
    place(start.id, moveBy(start.from, event.clientX - start.x, event.clientY - start.y, box));
  };
  /* Only the finger that picked a control up puts it down; a second touch neither moves nor drops it. */
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer === event.pointerId) drag.current = undefined;
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = NUDGE[event.key];
    const element = selected && layer.current && controlElements(layer.current).get(selected);
    if (!step || !selected || !element || !layer.current) return;
    event.preventDefault();
    const box = layer.current.getBoundingClientRect();
    place(selected, moveBy(centreOf(layer.current, element), step[0] * scale, step[1] * scale, box));
  };

  const set = layout?.set ?? inputs.controls?.gameplay;
  return (
    <div
      ref={outer}
      className="ogm-controller-stage"
      style={{
        aspectRatio: `${frame.width} / ${frame.height}`,
        width: `min(100%, calc(56svh * ${frame.width / frame.height}))`,
        backgroundImage: backdrop ? `url(${JSON.stringify(backdrop)})` : undefined,
      }}
      data-orientation={shape}
    >
      <div className="ogm-controller-frame" style={{ width: frame.width, height: frame.height, scale: String(scale) }}>
        <div ref={layer} />
        {floatZones(set).map((zone) => (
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
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={nudge}
        />
      </div>
    </div>
  );
}
