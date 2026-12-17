import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { LicenceBadge, type LicenceKind } from '../Catalogue';
import { PreviewIcon } from './PreviewIcon';
import './cat-board.css';
import './map-preview.css';

type Size = { width: number; height: number };

/**
 * A high-resolution map that fills the stage and can be enlarged with touch or buttons. Markup and classes are
 * CatMap.dc.html line 18: the cover stage, the `.gf` zoom group and the `.gf` summary card with the minimap.
 */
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
  const [natural, setNatural] = useState<Size>();
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const surface = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | undefined>(undefined);

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // At 100% the image covers the stage, as the board's map does; zoom enlarges it from there.
  const cover = natural ? Math.max(stage.width / natural.width, stage.height / natural.height) : 0;
  const size = (scale: number) =>
    natural && cover
      ? { width: natural.width * cover * scale, height: natural.height * cover * scale }
      : { width: stage.width * scale, height: stage.height * scale };
  const bounded = (point: { x: number; y: number }, scale: number) => {
    const shown = size(scale);
    const x = Math.max(0, (shown.width - stage.width) / 2);
    const y = Math.max(0, (shown.height - stage.height) / 2);
    return { x: Math.max(-x, Math.min(x, point.x)), y: Math.max(-y, Math.min(y, point.y)) };
  };
  const changeZoom = (value: number) => {
    const next = Math.max(1, Math.min(3, value));
    setZoom(next);
    setOffset((current) => bounded(current, next));
  };
  const distance = () => {
    const points = [...pointers.current.values()];
    return points.length === 2 ? Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y) : 0;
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
    } else if (pointers.current.size === 1) {
      setOffset((current) =>
        bounded({ x: current.x + event.clientX - previous.x, y: current.y + event.clientY - previous.y }, zoom),
      );
    }
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    pinch.current = undefined;
  };

  const shown = size(zoom);
  const left = (stage.width - shown.width) / 2 + offset.x;
  const top = (stage.height - shown.height) / 2 + offset.y;
  // The minimap frame marks the part of the whole image the stage shows.
  const frame = (start: number, span: number, whole: number) => {
    if (!whole) return { start: 0, span: 100 };
    const visible = Math.min(1, span / whole);
    return { start: Math.max(0, Math.min(1 - visible, -start / whole)) * 100, span: visible * 100 };
  };
  const horizontal = frame(left, stage.width, shown.width);
  const vertical = frame(top, stage.height, shown.height);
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
        onLoad={(event) =>
          setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
        }
        style={{ left, top, width: shown.width || '100%', height: shown.height || '100%' }}
        draggable={false}
      />
      <div className="gf ogm-map-controls">
        <button type="button" className="fb ic" aria-label="Zoom in" onClick={() => changeZoom(zoom + 0.5)}>
          <PreviewIcon name="zoom-in" />
        </button>
        <button type="button" className="fb ic" aria-label="Zoom out" onClick={() => changeZoom(zoom - 0.5)}>
          <PreviewIcon name="zoom-out" />
        </button>
      </div>
      <div className="gf ogm-map-summary">
        <div className="ogm-map-mini">
          <img src={source} alt="" />
          <span
            aria-hidden="true"
            style={{
              left: `${horizontal.start}%`,
              top: `${vertical.start}%`,
              width: `${horizontal.span}%`,
              height: `${vertical.span}%`,
            }}
          />
        </div>
        <div className="ogm-map-text">
          <div className="h3">{title}</div>
          <div className="sub">{pack}</div>
          {license && (
            <div>
              <LicenceBadge kind={license} className="lic" />
            </div>
          )}
        </div>
        <span className="t-num">{Math.round(zoom * 100)}%</span>
      </div>
    </div>
  );
}
