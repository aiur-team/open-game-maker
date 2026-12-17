import { useEffect, useRef, useState } from 'react';
import { GlassButton } from '../Glass';
import { GlassSlider } from '../GlassForms';
import { LicenceBadge, type LicenceKind } from '../Catalogue';
import { apiMediaProps } from '../../../lib/api/origin';
import { poseKey, type Clip, useAnimationStages } from './use-animation-stages';
import { PlaybackClock } from './playback-clock';
import './cat-board.css';
import './animation-preview.css';

type Props = {
  source: string;
  clips: readonly Clip[];
  license?: LicenceKind;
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

/**
 * Plays one rigged model in one or two synchronized views. The full layout is the CatAnim and CatAnimCompare boards'
 * markup (CatAnim.dc.html and CatAnimCompare.dc.html line 19); `compact` is the editor picker's (CatEditorAnim.html).
 */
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
  const togglePlaying = () => {
    clock.current.frame(performance.now());
    clock.current.setPlaying(!playing);
    setPlaying(!playing);
  };
  const seek = (value: number) => {
    clock.current.seek(value);
    setTime(value);
  };
  const toggleLoop = () => {
    loopRef.current = !loop;
    setLoop(!loop);
  };
  const playIcon = (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
      <path d={playing ? 'M6.5 5h4v14h-4zM13.5 5h4v14h-4z' : 'M6.5 5v14l11-7z'} />
    </svg>
  );
  const loopIcon = (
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
  );
  // The board's clip row (`.clip` with `.t`, `.cnt` and `.s`); the editor picker keeps its own classes.
  const row = compact
    ? {
        clip: 'ogm-animation-clip',
        name: 'ogm-animation-clip-name',
        badge: 'ogm-animation-clip-badge',
        time: 'ogm-animation-time',
      }
    : { clip: 'clip', name: 't', badge: 'cnt', time: 's' };
  const clipList = (
    <div className="ogm-animation-clips">
      {clips.map((clip, index) => (
        <button
          key={`${clip.source ?? source}:${clip.name}:${index}`}
          type="button"
          className={row.clip}
          aria-pressed={(compare ? other : selected) === index}
          onClick={() => {
            if (compare) setOther(index);
            else setSelected(index);
            onClipSelect?.(index);
          }}
        >
          <ClipThumbnail src={clip.thumb ?? poses.get(poseKey(clip.source ?? source, clip.name))} />
          <span className={row.name}>
            {clipTitle(clip.name)}
            {clip.note && <small>{clip.note}</small>}
          </span>
          {compare && selected === index && <span className={row.badge}>A</span>}
          {compare && other === index && <span className={row.badge}>B</span>}
          <span className={row.time}>{clip.duration_s.toFixed(1)} s</span>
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
          <GlassButton embedded tone="info" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlaying}>
            {playIcon}
          </GlassButton>
          <GlassSlider
            aria-label="Playback position"
            min={0}
            max={duration}
            step="any"
            value={position}
            onChange={(event) => seek(Number(event.currentTarget.value))}
          />
          <GlassButton embedded aria-label="Loop" aria-pressed={loop} onClick={toggleLoop}>
            {loopIcon}
          </GlassButton>
        </div>
      </div>
    );
  const progress = `${(position / duration) * 100}%`;
  return (
    <div className="ogm-animation-preview">
      <div className={`ogm-animation-stages${compare ? ' compare' : ''}`}>
        <div className="stage ogm-animation-stage">
          <canvas ref={first} aria-label={active.name} />
          {compare && <span className="cnt ogm-animation-badge">A</span>}
          {!compare && license && <LicenceBadge kind={license} className="lic ogm-animation-licence" />}
          {!compare && rigSource && rigSource !== loadedBaseRig && (
            <div className="gf ogm-animation-rig" role="group" aria-label="Rig">
              <button
                type="button"
                className={`fb ic${useHero ? '' : ' on'}`}
                aria-label="Mannequin"
                aria-pressed={!useHero}
                onClick={() => setUseHero(false)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0 1 16 0" />
                </svg>
              </button>
              <button
                type="button"
                className={`fb ic${useHero ? ' on' : ''}`}
                aria-label="Game hero rig"
                aria-pressed={useHero}
                onClick={() => setUseHero(true)}
              >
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
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 2l4 4-1 5-3 2-3-2-1-5zM4 22l2-6 6-3 6 3 2 6" />
                  </svg>
                )}
              </button>
            </div>
          )}
        </div>
        {compare && (
          <div className="stage ogm-animation-stage">
            <canvas ref={second} aria-label={secondary?.name} />
            <span className="cnt ogm-animation-badge">B</span>
          </div>
        )}
      </div>
      {error && <p role="alert">Preview unavailable</p>}
      <div className="gf ogm-animation-controls">
        <div className="ogm-animation-transport">
          <button
            type="button"
            className="fb acc ic ogm-animation-play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={togglePlaying}
          >
            {playIcon}
          </button>
          <div className="rng">
            <b style={{ width: progress }} />
            <i style={{ left: progress }} />
            <input
              type="range"
              aria-label="Playback position"
              min={0}
              max={duration}
              step="any"
              value={position}
              onChange={(event) => seek(Number(event.currentTarget.value))}
            />
          </div>
          <span className="t-num">
            {position.toFixed(1)} / {duration.toFixed(1)} s
          </span>
        </div>
        <div className="ogm-animation-options">
          <button
            type="button"
            className={`fb ic${loop ? ' on' : ''}`}
            aria-label="Loop"
            aria-pressed={loop}
            onClick={toggleLoop}
          >
            {loopIcon}
          </button>
          {[0.5, 1, 2].map((speed) => (
            <button
              key={speed}
              type="button"
              className={`fb${rate === speed ? ' on' : ''}`}
              aria-pressed={rate === speed}
              onClick={() => {
                clock.current.frame(performance.now());
                clock.current.setRate(speed);
                setRate(speed);
              }}
            >
              {speed}×
            </button>
          ))}
          <span className="ogm-animation-spacer" />
          {clips.length > 1 && (
            <button
              type="button"
              className={`fb ic${compare ? ' on' : ''}`}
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
            </button>
          )}
        </div>
      </div>
      {clipList}
    </div>
  );
}

function clipTitle(name: string) {
  return name
    .replaceAll('_', ' ')
    .replace(/(\s)([A-Z])/g, (_, space: string, letter: string) => space + letter.toLowerCase());
}

function ClipThumbnail({ src }: { src?: string }) {
  return src && <img className="ogm-animation-pose" {...apiMediaProps(src)} alt="" loading="lazy" />;
}
