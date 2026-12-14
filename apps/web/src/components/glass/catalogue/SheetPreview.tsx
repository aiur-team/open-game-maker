import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { GlassButton } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { PreviewIcon } from './PreviewIcon';
import { installCapture } from './capture';
import './sheet-preview.css';

type Props = {
  source: string;
  title: string;
  columns: number;
  rows: number;
  frames: number;
  fps: number;
  frameIndices?: readonly number[];
  frameAspect?: number;
  frameWidth?: number;
  frameHeight?: number;
  spacing?: number;
  margin?: number;
  screenshots?: readonly string[];
};
/** Playback for a uniformly gridded sheet, plus its stills. */
export function SheetPreview({
  source,
  title,
  columns,
  rows,
  frames,
  fps,
  frameIndices,
  frameAspect = 1,
  frameWidth,
  frameHeight,
  spacing = 0,
  margin = 0,
  screenshots = [],
}: Props) {
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const count = frameIndices?.length || Math.max(1, Math.min(Math.floor(frames) || 1, Math.max(1, columns * rows)));
  const cols = Math.max(1, Math.floor(columns) || 1);
  const rowCount = Math.max(1, Math.floor(rows) || 1);
  const index = frame % count;
  const current = frameIndices?.[index] ?? index;
  useEffect(() => {
    setFrame(0);
  }, [source]);
  useEffect(() => {
    const releaseCapture = installCapture(async (seconds) => {
      const rate = Number.isFinite(fps) && fps > 0 ? fps : 0;
      flushSync(() => setFrame(Math.max(0, Math.floor(seconds * rate)) % count));
    });
    if (releaseCapture) return releaseCapture;
    if (!playing || !Number.isFinite(fps) || fps <= 0) return;
    const timer = window.setInterval(() => setFrame((value) => (value + 1) % count), 1000 / fps);
    return () => window.clearInterval(timer);
  }, [playing, fps, count]);
  const axis = (count: number, cell: number | undefined, index: number) => {
    const dimension = cell && Number.isFinite(cell) && cell > 0 ? cell : 1;
    const gap = cell && Number.isFinite(spacing) ? Math.max(0, spacing) : 0;
    const edge = cell && Number.isFinite(margin) ? Math.max(0, margin) : 0;
    const total = 2 * edge + count * dimension + (count - 1) * gap;
    return {
      size: (total * 100) / dimension,
      position: total === dimension ? 0 : ((edge + index * (dimension + gap)) * 100) / (total - dimension),
    };
  };
  const x = axis(cols, frameWidth, current % cols);
  const y = axis(rowCount, frameHeight, Math.floor(current / cols));
  return (
    <div className="ogm-sheet-preview">
      <div
        role="img"
        aria-label={title}
        className="ogm-sheet-frame"
        style={{
          aspectRatio: Number.isFinite(frameAspect) && frameAspect > 0 ? frameAspect : 1,
          backgroundImage: `url(${JSON.stringify(source)})`,
          backgroundSize: `${x.size}% ${y.size}%`,
          backgroundPosition: `${x.position}% ${y.position}%`,
        }}
      />
      <GlassButton aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>
        <PreviewIcon name={playing ? 'pause' : 'play'} />
      </GlassButton>
      <div className="ogm-sheet-strip">
        {screenshots.map((image, index) => (
          <button
            type="button"
            key={image}
            aria-label={`Open screenshot ${index + 1}`}
            onClick={() => setLightbox(index)}
          >
            <img src={image} alt="" />
          </button>
        ))}
      </div>
      {lightbox !== null && (
        <GlassDialog onClose={() => setLightbox(null)} title={title}>
          <img className="ogm-sheet-lightbox" src={screenshots[lightbox]} alt={title} />
        </GlassDialog>
      )}
    </div>
  );
}
