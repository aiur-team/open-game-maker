import { useRef, useState, type PointerEvent } from 'react';
import { GlassButton, GlassPane } from '../Glass';
import { LicenceBadge, type LicenceKind } from '../Catalogue';
import { PreviewIcon } from './PreviewIcon';
import './map-preview.css';

/** A high-resolution map image that can be enlarged with touch or buttons. */
export function MapPreview({
  source,
  title,
  pack,
  license,
}: {
  source: string;
  title: string;
  pack: string;
  license?: LicenceKind;
}) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const surface = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | undefined>(undefined);
  const distance = () => {
    const points = [...pointers.current.values()];
    return points.length === 2 ? Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y) : 0;
  };
  const bounded = (point: { x: number; y: number }, scale: number) => {
    const x = ((surface.current?.clientWidth ?? 0) * (scale - 1)) / 2;
    const y = ((surface.current?.clientHeight ?? 0) * (scale - 1)) / 2;
    return { x: Math.max(-x, Math.min(x, point.x)), y: Math.max(-y, Math.min(y, point.y)) };
  };
  const changeZoom = (value: number) => {
    const next = Math.max(1, Math.min(3, value));
    setZoom(next);
    setOffset((current) => bounded(current, next));
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) pinch.current = { distance: distance(), zoom };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const previous = pointers.current.get(event.pointerId)!;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && pinch.current.distance > 0 && pointers.current.size === 2) {
      changeZoom((pinch.current.zoom * distance()) / pinch.current.distance);
    } else if (pointers.current.size === 1 && zoom > 1) {
      setOffset((current) =>
        bounded({ x: current.x + event.clientX - previous.x, y: current.y + event.clientY - previous.y }, zoom),
      );
    }
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    pinch.current = undefined;
  };
  const fraction = 1 / zoom;
  const position = (offsetValue: number, size: number) =>
    Math.max(0, Math.min(1 - fraction, (1 - fraction) / 2 - (size ? offsetValue / (size * zoom) : 0))) * 100;
  return (
    <div
      ref={surface}
      className="ogm-map-preview"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <img
        className="ogm-map-image"
        src={source}
        alt={title}
        style={{
          transform: offset.x || offset.y ? `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` : `scale(${zoom})`,
        }}
        draggable={false}
      />
      <GlassPane className="ogm-map-controls">
        <GlassButton embedded aria-label="Zoom in" onClick={() => changeZoom(zoom + 0.5)}>
          <PreviewIcon name="zoom-in" />
        </GlassButton>
        <GlassButton embedded aria-label="Zoom out" onClick={() => changeZoom(zoom - 0.5)}>
          <PreviewIcon name="zoom-out" />
        </GlassButton>
      </GlassPane>
      <GlassPane className="ogm-map-summary">
        <div className="ogm-map-mini">
          <img src={source} alt="" />
          <span
            aria-hidden="true"
            style={{
              left: `${position(offset.x, surface.current?.clientWidth ?? 0)}%`,
              top: `${position(offset.y, surface.current?.clientHeight ?? 0)}%`,
              width: `${fraction * 100}%`,
              height: `${fraction * 100}%`,
            }}
          />
        </div>
        <div>
          <strong>{title}</strong>
          <small>{pack}</small>
          {license && <LicenceBadge kind={license} />}
        </div>
        <span>{Math.round(zoom * 100)}%</span>
      </GlassPane>
    </div>
  );
}
