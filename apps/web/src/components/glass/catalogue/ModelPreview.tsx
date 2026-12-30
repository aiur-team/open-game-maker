import { useEffect, useRef, useState } from 'react';
import { AnimationStage } from './animation-stage';
import { installCapture } from './capture';
import { PreviewIcon } from './PreviewIcon';
import { PreviewRange } from './PreviewRange';
import './cat-board.css';
import './model-preview.css';

export function ModelPreview({
  source,
  camera,
  title,
  resources,
  idle,
  related = [],
  onSelect,
}: {
  source: string;
  camera?: 'iso' | 'topdown' | 'follow';
  title: string;
  resources?: readonly { path: string; url: string }[];
  idle?: { source: string; name: string };
  related?: readonly { id: string; title: string; image?: string; selected?: boolean }[];
  onSelect?(id: string): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<AnimationStage | null>(null);
  const angle = useRef(camera === 'iso' ? Math.PI / 4 : 0);
  const turning = useRef(true);
  const zoomRef = useRef(1);
  const [rotation, setRotation] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!canvas.current) return;
    let view: AnimationStage;
    try {
      const elevation = camera === 'topdown' ? 6 : camera === 'follow' ? 0.18 : 0.5;
      view = new AnimationStage(canvas.current, 2.1, -0.2, elevation);
    } catch {
      setError(true);
      return;
    }
    stage.current = view;
    view.setZoom(zoomRef.current);
    let live = true;
    setError(false);
    const model = async () => {
      if (!live) return;
      return resources?.length ? view.load(source, undefined, undefined, resources) : view.load(source);
    };
    const ready = (idle ? view.load(idle.source, idle.name, source).catch(model) : model()).catch(() => {
      if (live) setError(true);
    });
    let previous: number | undefined;
    let elapsed = 0;
    let frame = 0;
    let lastUpdate = 0;
    const draw = (time: number) => {
      if (previous !== undefined && turning.current)
        angle.current = (angle.current + (time - previous) * 0.0003) % (2 * Math.PI);
      if (previous !== undefined) elapsed += (time - previous) / 1000;
      previous = time;
      view.setRotation(angle.current);
      view.render(elapsed, true);
      if (time - lastUpdate >= 100) {
        setRotation((angle.current * 180) / Math.PI);
        lastUpdate = time;
      }
      frame = requestAnimationFrame(draw);
    };
    const releaseCapture = installCapture(async (seconds) => {
      await ready;
      if (!live) return;
      const radians = (seconds * 0.3) % (2 * Math.PI);
      view.setRotation(radians);
      view.render(seconds, true);
      setRotation((radians * 180) / Math.PI);
    });
    if (!releaseCapture) frame = requestAnimationFrame(draw);
    return () => {
      live = false;
      releaseCapture?.();
      cancelAnimationFrame(frame);
      view.dispose();
      stage.current = null;
    };
  }, [source, resources, idle, camera]);
  const changeZoom = (next: number) => {
    const bounded = Math.max(1, Math.min(3, next));
    zoomRef.current = bounded;
    stage.current?.setZoom(bounded);
    setZoom(bounded);
  };
  return (
    <div className="ogm-model-preview">
      <div className="stage ogm-model-stage">
        <canvas ref={canvas} aria-label={title} />
        <div aria-hidden="true" className="ogm-model-ring" />
        <div className="gf ogm-model-zoom">
          <button type="button" className="fb ic" aria-label="Zoom in" onClick={() => changeZoom(zoom + 0.5)}>
            <PreviewIcon name="zoom-in" size={18} />
          </button>
          <button type="button" className="fb ic" aria-label="Zoom out" onClick={() => changeZoom(zoom - 0.5)}>
            <PreviewIcon name="zoom-out" size={18} />
          </button>
        </div>
      </div>
      {error && <p role="alert">Preview unavailable</p>}
      <div className="gf ogm-model-controls">
        <button
          type="button"
          className={`fb ic ogm-model-turn${playing ? ' on' : ''}`}
          aria-label={playing ? 'Turntable on' : 'Turntable off'}
          aria-pressed={playing}
          onClick={() => {
            turning.current = !playing;
            setPlaying(!playing);
          }}
        >
          <PreviewIcon name="turn" size={18} />
        </button>
        <PreviewRange
          label="Rotation"
          max={360}
          value={rotation}
          onSeek={(degrees) => {
            angle.current = (degrees * Math.PI) / 180;
            setRotation(degrees);
          }}
        />
        <span className="t-num">{Math.round(rotation)}°</span>
      </div>
      {related.length > 0 && (
        <div className="ogm-model-related">
          {related.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tile${item.selected ? ' sel' : ''}`}
              aria-label={item.title}
              aria-pressed={!!item.selected}
              onClick={() => onSelect?.(item.id)}
            >
              <span className="im">{item.image && <img src={item.image} alt="" />}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
