import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane, GlassRow } from '../Glass';
import { GlassMenu } from '../GlassChrome';
import {
  BrowserImage,
  BrowserReviewCircle,
  BrowserSelectionCircle,
  browserStateLabels,
  itemArtKey,
  reviewLabel,
} from './AssetBrowserCards';
import { SelectAllCircle } from './AssetBrowserSelectAll';
import { AssetBrowserWaveform } from './AssetBrowserWaveform';
import type {
  AssetBrowserAlbum,
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReview,
  AssetBrowserWaveformLoader,
} from './types';

function trackTime(duration: number | undefined, shortEffect: boolean) {
  if (duration === undefined || !Number.isFinite(duration) || duration < 0) return undefined;
  if (shortEffect && duration < 10) return `${Number(duration.toFixed(1))} s`;
  return `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;
}

type Playback = { id: string; progress: number; playing: boolean; failed: boolean };

export function AssetBrowserTracks({
  tracks,
  albums,
  selected,
  onToggle,
  onOpenAsset,
  onDisliked,
  onReview,
  itemReview,
  loadWaveform,
}: {
  tracks: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  selected: ReadonlySet<string>;
  onToggle(item: AssetBrowserItem): void;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  onDisliked(item: AssetBrowserItem): void;
  onReview?: AssetBrowserOpenReview;
  itemReview?(item: AssetBrowserItem): AssetBrowserReview;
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
    const review = itemReview?.(item);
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
            artKey={itemArtKey(item)}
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
          <AssetBrowserWaveform
            audio={item.audio}
            load={loadWaveform}
            progress={active?.progress}
            playing={active?.playing}
            className="asset-browser-track-wave"
          />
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

const albumGap = 14;
/** `grid-auto-rows` of the wide album grid. */
const albumRow = 4;

/** Albums hold from one track to dozens. Each takes the rows its height needs, so the next one starts right under it. */
function fitAlbum(album: HTMLElement | null) {
  if (!album || typeof ResizeObserver === 'undefined') return;
  const fit = () => {
    const rows = Math.ceil((album.offsetHeight + albumGap) / albumRow);
    album.style.setProperty('--asset-browser-album-rows', String(rows));
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(album);
  return () => observer.disconnect();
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
        <BrowserImage image={art ? { src: art } : undefined} icon="audio" artKey={album.id} />
      </span>
      <span className="asset-browser-album-name">
        <strong>{album.title}</strong>
        {album.artist && <span>{album.artist}</span>}
      </span>
    </>
  );
  return (
    <GlassPane ref={fitAlbum} className="asset-browser-album" role="group" aria-label={album.title}>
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
        {album.onToggle ? (
          <SelectAllCircle
            title={album.title}
            selected={album.selected}
            selecting={album.selecting}
            review={review}
            onToggle={() => void album.onToggle?.()}
          />
        ) : (
          review &&
          onReview && <BrowserReviewCircle action={`Rate all of ${album.title}`} review={review} onOpen={onReview} />
        )}
      </header>
      {album.tracks.map(renderTrack)}
    </GlassPane>
  );
}
