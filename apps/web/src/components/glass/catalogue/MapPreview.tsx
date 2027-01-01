import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import { LicenceBadge, type LicenceKind } from '../Catalogue';
import { PreviewIcon } from './PreviewIcon';
import './cat-board.css';
import './map-preview.css';

type Size = { width: number; height: number };
/** The board's minimap thumbnail (CatMap.dc.html line 18). */
const MINI: Size = { width: 96, height: 110 };

/**
 * A high-resolution map that fills the stage and can be enlarged with touch or buttons. Markup and classes are
 * CatMap.dc.html line 18: the cover stage, the `.gf` zoom group and the `.gf` summary card with the minimap.
 * A `picture` is the same stage for any one image: it shows whole at 100% and has no summary card.
 */
export function MapPreview({
  source: small,
  original,
  title,
  pack,
  license,
  picture,
}: {
  source: string;
  /** The same picture in full, when it is big: zooming in loads it. */
  original?: string;
  title: string;
  pack?: string;
  license?: LicenceKind;
  picture?: { pixelated?: boolean };
}) {
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState<string>();
  const source = full && full === original ? full : small;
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

  // At 100% a map covers the stage, as its board does, and a picture fits inside it; zoom enlarges from there.
  const fit = picture ? Math.min : Math.max;
  const cover = natural ? fit(stage.width / natural.width, stage.height / natural.height) : 0;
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
    if (next > 1 && original && full !== original) {
      const image = Object.assign(new Image(), apiMediaProps(original));
      image.onload = () => setFull(original);
    }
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
  // Clamped on every render so a resize or rotation after panning never uncovers the stage.
  const view = bounded(offset, zoom);
  const left = (stage.width - shown.width) / 2 + view.x;
  const top = (stage.height - shown.height) / 2 + view.y;
  // The minimap frame marks the part of the image the stage shows, in the 96x110 thumbnail's own cover crop.
  const mini = natural ? Math.max(MINI.width / natural.width, MINI.height / natural.height) : 0;
  const frame = (start: number, span: number, whole: number, image: number, box: number) => {
    if (!whole || !mini) return { start: 0, span: 100 };
    const drawn = image * mini;
    const visible = Math.min(1, span / whole);
    const from = Math.max(0, Math.min(1 - visible, -start / whole));
    const edge = Math.max(0, Math.min(box, (box - drawn) / 2 + from * drawn));
    const end = Math.max(0, Math.min(box, (box - drawn) / 2 + (from + visible) * drawn));
    return { start: (edge / box) * 100, span: ((end - edge) / box) * 100 };
  };
  const horizontal = frame(left, stage.width, shown.width, natural?.width ?? 0, MINI.width);
  const vertical = frame(top, stage.height, shown.height, natural?.height ?? 0, MINI.height);
  return (
    <div
      ref={surface}
      className="ogm-map-preview"
      data-picture={picture ? (picture.pixelated ? 'pixelated' : 'smooth') : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <img
        className="ogm-map-image"
        {...apiMediaProps(source)}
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
      {!picture && (
        <div className="gf ogm-map-summary">
          <div className="ogm-map-mini">
            <img src={small} alt="" />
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
      )}
    </div>
  );
}
