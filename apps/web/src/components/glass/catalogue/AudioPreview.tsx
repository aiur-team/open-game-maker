import { AudioKinds } from './AudioKinds';
import { PreviewIcon } from './PreviewIcon';
import { useAudioTracks, type Track } from './use-audio-tracks';
import './cat-board.css';
import './audio-preview.css';
export function AudioPreview({
  tracks,
  kind,
  onKindChange,
  candidates = [],
  onChoose,
  autoPlay = false,
}: {
  tracks: readonly [] | readonly [Track] | readonly [Track, Track];
  kind?: 'music' | 'sfx' | 'voice';
  onKindChange?(kind: 'music' | 'sfx' | 'voice'): void;
  candidates?: readonly Track[];
  onChoose?(track: Track, trigger: HTMLButtonElement): void;
  /** Starts the comparison track. */
  autoPlay?: boolean;
}) {
  const {
    engine,
    load,
    buffers,
    peaks,
    playing,
    setPlaying,
    selected,
    setSelected,
    loop,
    setLoop,
    time,
    setTime,
    error,
    setError,
    loading,
  } = useAudioTracks(tracks, autoPlay);
  const toggle = async () => {
    // Safari lets sound start only within the tap itself, before anything has loaded.
    load.current?.resume();
    if (!engine.current && !(await load.current?.join(0))) return;
    const current = engine.current;
    if (!current) return;
    if (playing) {
      current.pause();
      setPlaying(false);
      return;
    }
    try {
      await current.play();
      if (engine.current === current) setPlaying(true);
    } catch {
      if (engine.current === current) setError(true);
    }
  };
  return (
    <div className="ogm-audio-preview">
      {kind && onKindChange && <AudioKinds kind={kind} onKindChange={onKindChange} />}
      {tracks.map((track, index) => {
        const buffer = buffers[index];
        const duration = buffer?.duration ?? track.duration ?? 0;
        const bars = peaks[index] ?? track.peaks;
        const position = duration ? (loop ? time % duration : Math.min(time, duration)) : 0;
        return (
          <div key={track.url} className={`gf ogm-audio-track${index === selected ? ' selected' : ''}`}>
            <div className="ogm-audio-heading">
              <span className="cnt">{index === 0 ? 'A' : 'B'}</span>
              <div>
                <strong>{track.title}</strong>
                <div className="sub">{track.pack}</div>
              </div>
            </div>
            <div className="ogm-audio-scrub">
              <div className="wf" aria-hidden="true">
                {bars?.map((peak, bar) => (
                  <i
                    key={bar}
                    className={index !== selected || bar / bars.length > position / duration ? 'off' : ''}
                    style={{ height: `${Math.max(3, peak * 100)}%` }}
                  />
                ))}
              </div>
              <input
                aria-label={`Scrub ${track.title}`}
                type="range"
                min={0}
                max={duration || 1}
                step="any"
                value={position}
                disabled={!buffer}
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  const current = engine.current;
                  if (current)
                    void current.seek(next).catch(() => {
                      if (engine.current === current) {
                        setPlaying(false);
                        setError(true);
                      }
                    });
                  if (!loop && next >= (buffers[selected]?.duration ?? 0)) setPlaying(false);
                  setTime(next);
                }}
              />
            </div>
            <div className="t-num ogm-audio-times">
              <span>{formatTime(position)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>
        );
      })}
      {error && <p role="alert">Preview unavailable</p>}
      <div className="ogm-audio-controls">
        <button
          type="button"
          className={`gb round ogm-audio-loop${loop ? ' on' : ''}`}
          aria-label="Loop"
          aria-pressed={loop}
          disabled={!buffers.length}
          onClick={() => {
            engine.current?.setLoop(!loop);
            setTime(engine.current?.position ?? time);
            setLoop(!loop);
          }}
        >
          <PreviewIcon name="loop" />
        </button>
        <button
          type="button"
          className="gb lg acc"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={!tracks.length}
          aria-busy={loading === selected || undefined}
          onClick={() => void toggle()}
        >
          <PreviewIcon name={playing ? 'pause' : 'play'} size={24} />
        </button>
        {tracks.length > 1 && (
          <button
            type="button"
            className="gb round"
            aria-label="Switch A and B at the same time"
            disabled={loading !== undefined}
            onClick={() => {
              const next = selected === 0 ? 1 : 0;
              const turn = () => {
                engine.current?.select(next);
                setSelected(next);
              };
              if (buffers[next]) turn();
              else void load.current?.join(next).then((ready) => ready && turn());
            }}
          >
            <PreviewIcon name="swap" />
          </button>
        )}
      </div>
      {onChoose && (
        <div className="ogm-audio-list">
          {candidates
            .filter((candidate) => !tracks.some((track) => track.url === candidate.url))
            .map((candidate) => (
              <div className="clip ogm-audio-list-row" key={candidate.url}>
                <button
                  type="button"
                  className="fb ic"
                  aria-label={`Play ${candidate.title}`}
                  onClick={(event) => onChoose(candidate, event.currentTarget)}
                >
                  <PreviewIcon name="play-row" size={16} />
                </button>
                <span className="t">
                  {candidate.title}
                  <span className="sub">{candidate.pack}</span>
                </span>
                {candidate.duration !== undefined && Number.isFinite(candidate.duration) && candidate.duration >= 0 && (
                  <span className="s">{formatTime(candidate.duration)}</span>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
