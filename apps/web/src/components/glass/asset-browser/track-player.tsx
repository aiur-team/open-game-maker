import { useEffect, useRef, useState } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import { listen } from '../../../lib/sound/listen';
import { CatalogueWaveform } from '../Catalogue';
import type { AssetBrowserItem, AssetBrowserWaveformLoader } from './types';

const emptyWaveform: readonly number[] = [];

export type TrackPlayback = { id: string; progress: number; playing: boolean; failed: boolean };

/** A track's length as its row shows it. An effect under ten seconds reads better in seconds. */
export function trackTime(duration: number | undefined, shortEffect: boolean) {
  if (duration === undefined || !Number.isFinite(duration) || duration < 0) return undefined;
  if (shortEffect && duration < 10) return `${Number(duration.toFixed(1))} s`;
  return `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;
}

/* The list that is playing: a track started in one list stops the track of another, such as the sheet over it. */
let sounding: { element: HTMLAudioElement; item: AssetBrowserItem } | undefined;
const taken = new WeakSet<HTMLAudioElement>();

/** Takes the music that plays now, so that it goes on after its list closes. The caller stops it. */
export function takeMusic() {
  if (!sounding || sounding.element.paused || sounding.item.kind !== 'music') return undefined;
  const music = sounding;
  sounding = undefined;
  taken.add(music.element);
  return music;
}

/** Another origin's sound is silent in Web Audio unless the element asks for it with CORS, before it has a source. */
export function setTrackSource(element: HTMLAudioElement, url: string) {
  const { src, crossOrigin = null } = apiMediaProps(url);
  element.crossOrigin = crossOrigin;
  element.src = src!;
}

/**
 * Plays the tracks of a list, one at a time. The list renders `audio` once. Every row needs an id of its own, also when
 * two rows hold the same track; a row that leaves the list stops playing.
 */
export function useTrackPlayer(tracks: readonly AssetBrowserItem[]) {
  const player = useRef<HTMLAudioElement>(null);
  const [playback, setPlayback] = useState<TrackPlayback>();
  const playingSource = apiMediaProps(tracks.find((item) => item.id === playback?.id)?.audio?.src).src;

  useEffect(() => {
    const element = player.current;
    return () => {
      if (sounding?.element === element) sounding = undefined;
      if (!element?.hasAttribute('src') || taken.has(element)) return;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, []);

  useEffect(() => {
    const element = player.current;
    if (!element?.hasAttribute('src') || element.getAttribute('src') === playingSource) return;
    element.pause();
    element.removeAttribute('src');
    element.load();
    setPlayback(undefined);
  }, [playingSource]);

  const toggle = (item: AssetBrowserItem) => {
    const element = player.current;
    const { src } = apiMediaProps(item.audio?.src);
    if (!element || !src) return;
    if (element.getAttribute('src') !== src || playback?.id !== item.id) {
      setTrackSource(element, src);
      listen(element, item.kind === 'sfx' || item.kind === 'voice' ? item.kind : 'music', item.audio?.sound);
      setPlayback({ id: item.id, progress: 0, playing: false, failed: false });
    } else if (!element.paused) {
      element.pause();
      return;
    }
    if (sounding?.element !== element) sounding?.element.pause();
    sounding = { element, item };
    void element.play().catch(() => {
      if (element.getAttribute('src') !== src || !element.paused) return;
      setPlayback((current) => (current?.id === item.id ? { ...current, playing: false, failed: true } : current));
    });
  };

  const stop = () => player.current?.pause();

  const update = (patch: Partial<TrackPlayback>) => {
    setPlayback((current) => current && { ...current, ...patch });
  };

  const audio = (
    <audio
      ref={player}
      preload="none"
      onPlay={(event) => update({ playing: !event.currentTarget.paused, failed: false })}
      onPause={(event) => update({ playing: !event.currentTarget.paused })}
      onEnded={() => update({ playing: false, progress: 0 })}
      onError={(event) => {
        if (event.currentTarget.error) update({ playing: false, failed: true });
      }}
      onTimeUpdate={(event) => {
        const { currentTime, duration } = event.currentTarget;
        if (Number.isFinite(duration) && duration > 0) update({ progress: currentTime / duration });
      }}
    />
  );
  return { audio, playback, toggle, stop };
}

/** A track's waveform, coloured up to where it is playing. One that isn't in the item loads when the row shows. */
export function TrackWaveform({
  item,
  playback,
  loadWaveform,
  className = 'asset-browser-track-wave',
}: {
  item: Pick<AssetBrowserItem, 'audio'>;
  playback?: TrackPlayback;
  loadWaveform?: AssetBrowserWaveformLoader;
  className?: string;
}) {
  const { waveform, waveformUrl } = item.audio ?? {};
  return !waveform && waveformUrl && loadWaveform ? (
    <RemoteTrackWaveform
      key={waveformUrl}
      url={waveformUrl}
      load={loadWaveform}
      progress={playback?.progress}
      playing={playback?.playing}
      className={className}
    />
  ) : (
    <CatalogueWaveform peaks={waveform ?? emptyWaveform} progress={playback?.progress} className={className} />
  );
}

function RemoteTrackWaveform({
  url,
  load,
  progress,
  playing,
  className,
}: {
  url: string;
  load: AssetBrowserWaveformLoader;
  progress?: number;
  playing?: boolean;
  className: string;
}) {
  const row = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [peaks, setPeaks] = useState<readonly number[]>();
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: '100px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shouldLoad = (visible || playing) && !peaks;
  useEffect(() => {
    if (!shouldLoad) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const fetchPeaks = () => {
      void load(url, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.pending) timeout = setTimeout(fetchPeaks, result.retryAfterMs ?? 3000);
          else setPeaks(result.peaks ?? emptyWaveform);
        })
        .catch(() => {
          if (!controller.signal.aborted) setPeaks(emptyWaveform);
        });
    };
    fetchPeaks();
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [load, shouldLoad, url]);
  return (
    <span ref={row}>
      <CatalogueWaveform peaks={peaks ?? emptyWaveform} progress={progress} className={className} />
    </span>
  );
}
