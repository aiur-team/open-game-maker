import { useEffect, useRef, useState } from 'react';
import { GlassButton, GlassPane } from '../Glass';
import { GlassSlider } from '../GlassForms';
import { apiMediaProps } from '../../../lib/api/origin';
import { poseKey, type Clip, useAnimationStages } from './use-animation-stages';
import { PlaybackClock } from './playback-clock';
import './preview-license.css';
import './animation-preview.css';

type Props = {
  source: string;
  clips: readonly Clip[];
  license?: string;
  rigSource?: string;
  defaultRigSource?: string;
  fallbackRigSource?: string;
  rigResources?: readonly { path: string; url: string }[];
  mannequin?: boolean;
  onCompareChange?(compare: boolean): void;
  onClipSelect?(index: number): void;
  rigThumbnail?: string;
  resources?: readonly { path: string; url: string }[];
  poseThumbnails?: boolean;
  /** The editor picker's layout (CatEditorAnim.html): small stage beside the clip list, one transport row. */
  compact?: boolean;
  /**
   * Set when the parent owns the compare toggle. Opening it puts the first clip (the editor's current one) in A and
   * the clip that was playing in B; closing it plays B again.
   */
  compare?: boolean;
};

/** Plays one rigged model in one or two synchronized views. */
export function AnimationPreview({
  source,
  clips,
  license,
  rigSource,
  defaultRigSource,
  fallbackRigSource,
  rigResources,
  mannequin,
  onCompareChange,
  onClipSelect,
  rigThumbnail,
  resources,
  poseThumbnails = false,
  compact = false,
  compare: compareProp,
}: Props) {
  const first = useRef<HTMLCanvasElement>(null);
  const second = useRef<HTMLCanvasElement>(null);
  const clock = useRef(new PlaybackClock());
  const loopRef = useRef(true);
  const [selected, setSelected] = useState(0);
  const [other, setOther] = useState(1);
  const [compareState, setCompare] = useState(false);
  const compare = compareProp ?? compareState;
  const [seenCompare, setSeenCompare] = useState(compareProp);
  if (compareProp !== seenCompare) {
    setSeenCompare(compareProp);
    if (compareProp) {
      if (selected !== 0) setOther(selected);
      setSelected(0);
    } else if (compareProp === false) setSelected(other);
  }
  const [useHero, setUseHero] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [rate, setRate] = useState(1);
  const [time, setTime] = useState(0);
  const active = clips[selected];
  const secondary = clips[other];
  const { error, loadedBaseRig, poses } = useAnimationStages({
    first,
    second,
    clock,
    loopRef,
    active,
    secondary,
    compare,
    useHero,
    source,
    resources,
    rigSource,
    defaultRigSource,
    fallbackRigSource,
    rigResources,
    mannequin,
    poseClips: poseThumbnails ? clips : undefined,
    setTime,
  });

  useEffect(() => {
    clock.current.seek(0);
    setTime(0);
    setSelected(0);
    setOther(1);
  }, [source]);

  if (!active) return null;
  const duration = active.duration_s > 0 ? active.duration_s : 1;
  const position = loop ? time % duration : Math.min(time, duration);
  const playButton = (
    <GlassButton
      embedded
      tone="info"
      aria-label={playing ? 'Pause' : 'Play'}
      onClick={() => {
        clock.current.frame(performance.now());
        clock.current.setPlaying(!playing);
        setPlaying(!playing);
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
        <path d={playing ? 'M6.5 5h4v14h-4zM13.5 5h4v14h-4z' : 'M6.5 5v14l11-7z'} />
      </svg>
    </GlassButton>
  );
  const positionSlider = (
    <GlassSlider
      aria-label="Playback position"
      min={0}
      max={duration}
      step="any"
      value={position}
      onChange={(event) => {
        const value = Number(event.currentTarget.value);
        clock.current.seek(value);
        setTime(value);
      }}
    />
  );
  const loopButton = (
    <GlassButton
      embedded
      aria-label="Loop"
      aria-pressed={loop}
      onClick={() => {
        loopRef.current = !loop;
        setLoop(!loop);
      }}
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" />
      </svg>
    </GlassButton>
  );
  const clipList = (
    <div className="ogm-animation-clips">
      {clips.map((clip, index) => (
        <button
          key={`${clip.source ?? source}:${clip.name}:${index}`}
          type="button"
          className="ogm-animation-clip"
          aria-pressed={(compare ? other : selected) === index}
          onClick={() => {
            if (compare) setOther(index);
            else setSelected(index);
            onClipSelect?.(index);
          }}
        >
          <ClipThumbnail src={clip.thumb ?? poses.get(poseKey(clip.source ?? source, clip.name))} />
          <span className="ogm-animation-clip-name">
            {clip.name
              .replaceAll('_', ' ')
              .replace(/(\s)([A-Z])/g, (_, space: string, letter: string) => space + letter.toLowerCase())}
            {clip.note && <small>{clip.note}</small>}
          </span>
          {compare && selected === index && <span className="ogm-animation-clip-badge">A</span>}
          {compare && other === index && <span className="ogm-animation-clip-badge">B</span>}
          <span className="ogm-animation-time">{clip.duration_s.toFixed(1)} s</span>
        </button>
      ))}
    </div>
  );
  if (compact)
    return (
      <div className="ogm-animation-preview compact">
        <div className="ogm-animation-body">
          <div className="ogm-animation-stage">
            <canvas ref={first} aria-label={active.name} />
          </div>
          {clipList}
        </div>
        {error && <p role="alert">Preview unavailable</p>}
        <div className="ogm-animation-transport">
          {playButton}
          {positionSlider}
          {loopButton}
        </div>
      </div>
    );
  return (
    <div className="ogm-animation-preview">
      <div className={`ogm-animation-stages${compare ? ' compare' : ''}`}>
        <div className="ogm-animation-stage">
          <canvas ref={first} aria-label={active.name} />
          {compare && <span className="ogm-animation-badge">A</span>}
          {!compare && license && <span className="ogm-preview-license">{license}</span>}
          {!compare && rigSource && rigSource !== loadedBaseRig && (
            <GlassPane className="ogm-animation-rig" role="group" aria-label="Rig">
              <GlassButton embedded aria-label="Mannequin" aria-pressed={!useHero} onClick={() => setUseHero(false)}>
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0 1 16 0" />
                </svg>
              </GlassButton>
              <GlassButton embedded aria-label="Game hero rig" aria-pressed={useHero} onClick={() => setUseHero(true)}>
                {rigThumbnail ? (
                  <img {...apiMediaProps(rigThumbnail)} alt="" />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M12 2l4 4-1 5-3 2-3-2-1-5zM4 22l2-6 6-3 6 3 2 6" />
                  </svg>
                )}
              </GlassButton>
            </GlassPane>
          )}
        </div>
        {compare && (
          <div className="ogm-animation-stage">
            <canvas ref={second} aria-label={secondary?.name} />
            <span className="ogm-animation-badge">B</span>
          </div>
        )}
      </div>
      {error && <p role="alert">Preview unavailable</p>}
      <GlassPane className="ogm-animation-controls">
        <div className="ogm-animation-transport">
          {playButton}
          {positionSlider}
          <span className="ogm-animation-time">
            {position.toFixed(1)} / {duration.toFixed(1)} s
          </span>
        </div>
        <div className="ogm-animation-options">
          {loopButton}
          {[0.5, 1, 2].map((speed) => (
            <GlassButton
              key={speed}
              embedded
              aria-pressed={rate === speed}
              onClick={() => {
                clock.current.frame(performance.now());
                clock.current.setRate(speed);
                setRate(speed);
              }}
            >
              {speed}×
            </GlassButton>
          ))}
          {clips.length > 1 && (
            <GlassButton
              embedded
              className="ogm-animation-compare"
              aria-label={compare ? 'Close compare' : 'Compare two'}
              aria-pressed={compare}
              onClick={() => {
                setCompare(!compare);
                onCompareChange?.(!compare);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M12 3v18" />
              </svg>
            </GlassButton>
          )}
        </div>
      </GlassPane>
      {clipList}
    </div>
  );
}

function ClipThumbnail({ src }: { src?: string }) {
  return src && <img className="ogm-animation-pose" {...apiMediaProps(src)} alt="" loading="lazy" />;
}
