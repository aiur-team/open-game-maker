import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchApiResource } from '../../../lib/api/origin';
import { GlassButton, GlassPane } from '../Glass';
import { CatalogueIcon } from '../CatalogueIcon';
import { AudioPreviewEngine, waveform } from './audio-preview-engine';
import { PreviewIcon } from './PreviewIcon';
import './audio-preview.css';
type Track = { url: string; title: string; pack: string; license: string; duration?: number; note?: string };
export function AudioPreview({
  tracks,
  kind,
  onKindChange,
  candidates = [],
  onChoose,
  autoPlay = false,
  compact = false,
}: {
  tracks: readonly [] | readonly [Track] | readonly [Track, Track];
  kind?: 'music' | 'sfx' | 'voice';
  onKindChange?(kind: 'music' | 'sfx' | 'voice'): void;
  candidates?: readonly Track[];
  onChoose?(track: Track, trigger: HTMLButtonElement): void;
  /** `true` starts the comparison track. Use `'first'` to start the primary track. */
  autoPlay?: boolean | 'first';
  /** The editor picker's layout (CatEditorMusic.html): A/B rows without panes, times or licences. */
  compact?: boolean;
}) {
  const engine = useRef<AudioPreviewEngine | null>(null);
  const [buffers, setBuffers] = useState<readonly (AudioBuffer | undefined)[]>([]);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(0);
  const [loop, setLoop] = useState(true);
  const [time, setTime] = useState(0);
  const [error, setError] = useState(false);
  const urls = tracks.map((track) => track.url).join('\n');
  const peaks = useMemo(() => buffers.map((buffer) => buffer && waveform(buffer)), [buffers]);

  useEffect(() => {
    if (!urls) {
      setBuffers([]);
      setPlaying(false);
      setSelected(0);
      setTime(0);
      return;
    }
    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      setError(true);
      return;
    }
    const controller = new AbortController();
    let live = true;
    setBuffers([]);
    setError(false);
    setPlaying(false);
    setSelected(0);
    setLoop(true);
    setTime(0);
    const reportError = () => {
      if (live) setError(true);
    };
    const loads = urls.split('\n').map(async (url) => {
      try {
        const response = await fetchApiResource(url, { signal: controller.signal });
        if (!response.ok) throw new Error('Audio unavailable');
        return await context.decodeAudioData(await response.arrayBuffer());
      } catch {
        reportError();
        return undefined;
      }
    });
    const startPreview = async () => {
      const preferred = autoPlay === true ? 1 : 0;
      const other = preferred === 0 ? 1 : 0;
      const preferredBuffer = await loads[preferred];
      const firstBuffer = preferredBuffer ?? (await loads[other]);
      if (!live || !firstBuffer) return;

      const selectedIndex = preferredBuffer ? preferred : other;
      const decoded = selectedIndex === 0 ? [firstBuffer, undefined] : [undefined, firstBuffer];
      const current = new AudioPreviewEngine(context, decoded);
      current.select(selectedIndex);
      engine.current = current;
      setSelected(selectedIndex);
      setBuffers([...decoded]);

      if (preferredBuffer) {
        // The other track can join the same clock once its download and decode finish.
        void loads[other]
          ?.then((buffer) => {
            if (!live || !buffer) return;
            current.addTrack(other, buffer);
            decoded[other] = buffer;
            setBuffers([...decoded]);
          })
          .catch(reportError);
      }
      if (autoPlay && preferredBuffer) {
        await current.play();
        if (live) setPlaying(true);
      }
    };
    void startPreview().catch(reportError);
    return () => {
      live = false;
      controller.abort();
      if (engine.current) engine.current.dispose();
      else void context.close().catch(() => {});
      engine.current = null;
    };
  }, [urls, autoPlay]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (engine.current) {
        const position = engine.current.position;
        setTime(position);
        if (!loop && buffers.length && position >= (buffers[selected]?.duration ?? 0)) {
          engine.current.pause();
          setPlaying(false);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, loop, buffers, selected]);

  const toggle = async () => {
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
    <div className={`ogm-audio-preview${compact ? ' compact' : ''}`}>
      {kind && onKindChange && (
        <div className="ogm-audio-tabs" role="group" aria-label="Audio type">
          {(
            [
              ['music', 'Music'],
              ['sfx', 'SFX'],
              ['voice', 'Voices'],
            ] as const
          ).map(([value, label]) => (
            <GlassButton key={value} aria-pressed={kind === value} onClick={() => onKindChange(value)}>
              <CatalogueIcon name={value} />
              {label}
            </GlassButton>
          ))}
        </div>
      )}
      {tracks.map((track, index) => {
        const buffer = buffers[index];
        const duration = buffer?.duration ?? 0;
        const position = duration ? (loop ? time % duration : Math.min(time, duration)) : 0;
        const TrackBox = compact ? 'div' : GlassPane;
        return (
          <TrackBox key={track.url} className={`ogm-audio-track${index === selected ? ' selected' : ''}`}>
            <div className="ogm-audio-heading">
              <span className="ogm-audio-label">{index === 0 ? 'A' : 'B'}</span>
              {compact ? (
                <div>
                  {track.title}
                  {track.note && <small> · {track.note}</small>}
                </div>
              ) : (
                <div>
                  <strong>{track.title}</strong>
                  <small>{track.pack}</small>
                </div>
              )}
              {!compact && <span className="ogm-audio-license">{track.license}</span>}
            </div>
            <div className="ogm-audio-scrub">
              <div className="ogm-audio-waveform" aria-hidden="true">
                {buffer &&
                  peaks[index]!.map((peak, bar) => (
                    <i
                      key={bar}
                      className={bar / 56 > position / duration ? 'off' : ''}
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
            {!compact && (
              <div className="ogm-audio-times">
                <span>{formatTime(position)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            )}
          </TrackBox>
        );
      })}
      {error && <p role="alert">Preview unavailable</p>}
      <div className="ogm-audio-controls">
        <GlassButton
          embedded={compact}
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
        </GlassButton>
        <GlassButton
          embedded={compact}
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={!buffers.length}
          onClick={() => void toggle()}
        >
          <PreviewIcon name={playing ? 'pause' : 'play'} />
        </GlassButton>
        {tracks.length > 1 && (
          <GlassButton
            embedded={compact}
            aria-label="Switch A and B at the same time"
            disabled={!buffers[0] || !buffers[1]}
            onClick={() => {
              const next = selected === 0 ? 1 : 0;
              engine.current?.select(next);
              setSelected(next);
            }}
          >
            <PreviewIcon name="swap" />
          </GlassButton>
        )}
      </div>
      {onChoose && (
        <div className="ogm-audio-list">
          {candidates
            .filter((candidate) => !tracks.some((track) => track.url === candidate.url))
            .map((candidate) => (
              <div className="ogm-audio-list-row" key={candidate.url}>
                <GlassButton
                  embedded={compact}
                  aria-label={`Play ${candidate.title}`}
                  onClick={(event) => onChoose(candidate, event.currentTarget)}
                >
                  <PreviewIcon name="play" />
                </GlassButton>
                <div>
                  <strong>{candidate.title}</strong>
                  <small>{candidate.pack}</small>
                </div>
                <span className="ogm-audio-license">{candidate.license}</span>
                {candidate.duration !== undefined && Number.isFinite(candidate.duration) && candidate.duration >= 0 && (
                  <span className="ogm-audio-times">{formatTime(candidate.duration)}</span>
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
