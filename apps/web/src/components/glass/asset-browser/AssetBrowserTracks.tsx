import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CatalogueWaveform } from '../Catalogue';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane, GlassRow } from '../Glass';
import { GlassMenu } from '../GlassChrome';
import {
  BrowserImage,
  BrowserMarker,
  BrowserSelectionCircle,
  browserStateLabels,
  reviewLabel,
} from './AssetBrowserCards';
import type {
  AssetBrowserAlbum,
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReview,
  AssetBrowserWaveformLoader,
} from './types';

const emptyWaveform: readonly number[] = [];

function trackTime(duration: number | undefined, shortEffect: boolean) {
  if (duration === undefined || !Number.isFinite(duration) || duration < 0) return undefined;
  if (shortEffect && duration < 10) return `${Number(duration.toFixed(1))} s`;
  return `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;
}

type Playback = { id: string; progress: number; playing: boolean; failed: boolean };

function RemoteTrackWaveform({
  url,
  load,
  progress,
  playing,
}: {
  url: string;
  load: AssetBrowserWaveformLoader;
  progress?: number;
  playing?: boolean;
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
      <CatalogueWaveform peaks={peaks ?? emptyWaveform} progress={progress} className="asset-browser-track-wave" />
    </span>
  );
}

export function AssetBrowserTracks({
  tracks,
  albums,
  selected,
  onToggle,
  onOpenAsset,
  onDisliked,
  onReview,
  trackReview,
  loadWaveform,
}: {
  tracks: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  selected: ReadonlySet<string>;
  onToggle(item: AssetBrowserItem): void;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  onDisliked(item: AssetBrowserItem): void;
  onReview?: AssetBrowserOpenReview;
  trackReview?(item: AssetBrowserItem): AssetBrowserReview;
  loadWaveform?: AssetBrowserWaveformLoader;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const durationPrefix = useId();
  const [playback, setPlayback] = useState<Playback>();
  const playingSource = tracks.find((item) => item.id === playback?.id)?.audio?.src;

  useEffect(() => {
    const element = player.current;
    return () => {
      if (!element?.hasAttribute('src')) return;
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

  const togglePlay = (item: AssetBrowserItem) => {
    const element = player.current;
    const src = item.audio?.src;
    if (!element || !src) return;
    if (element.getAttribute('src') !== src || playback?.id !== item.id) {
      element.src = src;
      setPlayback({ id: item.id, progress: 0, playing: false, failed: false });
    } else if (!element.paused) {
      element.pause();
      return;
    }
    void element.play().catch(() => {
      if (element.getAttribute('src') !== src || !element.paused) return;
      setPlayback((current) => (current?.id === item.id ? { ...current, playing: false, failed: true } : current));
    });
  };

  const update = (patch: Partial<Playback>) => {
    setPlayback((current) => current && { ...current, ...patch });
  };

  const renderTrack = (item: AssetBrowserItem) => {
    const active = playback?.id === item.id ? playback : undefined;
    const duration = trackTime(item.audio?.duration, !!albums && item.kind === 'sfx');
    const durationId = `${durationPrefix}-${encodeURIComponent(item.id)}`;
    const isSelected = selected.has(item.id);
    const isDisliked = item.state === 'disliked';
    const review = trackReview?.(item);
    const reviewing = !!review && !!onReview;
    const actionable = reviewing || !!onOpenAsset || isDisliked;
    const Content = actionable ? GlassButton : 'div';
    return (
      <GlassRow
        className="asset-browser-track"
        key={item.id}
        aria-current={active?.playing || undefined}
        data-selected={isSelected}
        data-asset-state={item.state}
      >
        <GlassOrb
          aria-label={`${active?.playing ? 'Pause' : 'Play'} ${item.name}`}
          aria-pressed={albums ? !!active?.playing : undefined}
          className="asset-browser-track-player"
          disabled={!item.audio?.src}
          onClick={() => togglePlay(item)}
        >
          <BrowserImage
            image={item.image ? { src: item.image, mode: 'cover' } : undefined}
            icon={item.kind ?? 'audio'}
          />
          {item.audio?.src && (
            <span>
              <CatalogueIcon name={active?.playing ? 'pause' : 'play'} size={22} />
            </span>
          )}
        </GlassOrb>
        <Content
          className="asset-browser-track-content"
          {...(actionable
            ? {
                'aria-label': reviewing
                  ? reviewLabel(review)
                  : [item.name, item.state && browserStateLabels[item.state]].filter(Boolean).join(', '),
                'aria-describedby': duration ? durationId : undefined,
                'aria-haspopup': reviewing || isDisliked ? ('dialog' as const) : undefined,
                tone: 'ghost' as const,
                embedded: true,
                onClick: (event: React.MouseEvent<HTMLElement>) => {
                  if (review && onReview)
                    onReview(
                      { ...review, onDetails: onOpenAsset ? () => onOpenAsset(item) : review.onDetails },
                      event.currentTarget,
                    );
                  else if (isDisliked) onDisliked(item);
                  else onOpenAsset?.(item);
                },
              }
            : {})}
        >
          <span className="asset-browser-track-name">{item.name}</span>
          {!item.audio?.waveform && item.audio?.waveformUrl && loadWaveform ? (
            <RemoteTrackWaveform
              key={item.audio.waveformUrl}
              url={item.audio.waveformUrl}
              load={loadWaveform}
              progress={active?.progress}
              playing={active?.playing}
            />
          ) : (
            <CatalogueWaveform
              peaks={item.audio?.waveform ?? emptyWaveform}
              progress={active?.progress}
              className="asset-browser-track-wave"
            />
          )}
          <span className="asset-browser-track-sub">
            {!albums && item.pack && <span>{item.pack}</span>}
            {duration && <span id={durationId}>{duration}</span>}
          </span>
          {active?.failed && (
            <span className="asset-browser-track-sub" role="status">
              Preview unavailable
            </span>
          )}
        </Content>
        <BrowserSelectionCircle
          item={item}
          review={review}
          selected={isSelected}
          onToggle={() => onToggle(item)}
          describedBy={duration ? durationId : undefined}
        />
      </GlassRow>
    );
  };

  return (
    <div className="asset-browser-tracks" data-albums={!!albums}>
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
      {albums ? (
        albums.map((album) => <Album key={album.id} album={album} renderTrack={renderTrack} onReview={onReview} />)
      ) : (
        <GlassMenu label="Tracks" layout="list" className="asset-browser-track-list">
          {tracks.map(renderTrack)}
        </GlassMenu>
      )}
    </div>
  );
}

function Album({
  album,
  renderTrack,
  onReview,
}: {
  album: AssetBrowserAlbum;
  renderTrack(item: AssetBrowserItem): ReactNode;
  onReview?: AssetBrowserOpenReview;
}) {
  const art = album.tracks[0]?.image;
  const review = album.review;
  const identity = (
    <>
      <span className="asset-browser-album-art">
        <BrowserImage image={art ? { src: art } : undefined} icon="audio" />
      </span>
      <span className="asset-browser-album-name">
        <strong>{album.title}</strong>
        {album.artist && <span>{album.artist}</span>}
      </span>
    </>
  );
  return (
    <GlassPane className="asset-browser-album" role="group" aria-label={album.title}>
      <header className="asset-browser-album-head">
        {album.onOpen || (review && onReview) ? (
          <GlassButton
            tone="ghost"
            embedded
            className="asset-browser-album-identity"
            aria-label={review && onReview ? reviewLabel(review) : undefined}
            aria-haspopup={review && onReview ? 'dialog' : undefined}
            onClick={(event) => {
              if (review && onReview)
                onReview({ ...review, onDetails: album.onOpen ?? review.onDetails }, event.currentTarget);
              else album.onOpen?.();
            }}
          >
            {identity}
          </GlassButton>
        ) : (
          <div className="asset-browser-album-identity">{identity}</div>
        )}
        <span className="asset-browser-album-count" aria-label={`${album.count} tracks`}>
          {album.count}
        </span>
        {album.onToggle && (
          <GlassOrb
            className="asset-browser-review-circle asset-browser-album-select"
            size="sm"
            aria-label={`Select all of ${album.title}`}
            aria-pressed={album.selected}
            aria-busy={album.selecting || undefined}
            disabled={album.selecting}
            onClick={album.onToggle}
          >
            {album.selected === true ? (
              <CatalogueIcon name="check" size={16} />
            ) : album.selected === 'mixed' ? (
              <CatalogueIcon name="minus" size={16} />
            ) : (
              review?.vote && (
                <BrowserMarker
                  item={{ id: album.id, name: album.title, state: review.vote === 'want' ? 'allowed' : 'disliked' }}
                  selected={false}
                />
              )
            )}
            {review?.note && <span className="asset-browser-review-note-dot" aria-hidden="true" />}
          </GlassOrb>
        )}
      </header>
      {album.tracks.map(renderTrack)}
    </GlassPane>
  );
}
