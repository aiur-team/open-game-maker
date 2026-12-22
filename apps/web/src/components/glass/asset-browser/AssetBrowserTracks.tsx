import { useId, type ReactNode } from 'react';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane, GlassRow } from '../Glass';
import { BrowserImage, BrowserMarker, BrowserReviewCircle, browserStateLabels } from './AssetBrowserCards';
import type {
  AssetBrowserAlbum,
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReview,
  AssetBrowserWaveformLoader,
} from './types';
import { TrackWaveform, trackTime, useTrackPlayer } from './track-player';

export function AssetBrowserTracks({
  tracks,
  albums,
  selected,
  onToggle,
  onOpenAsset,
  onReview,
  trackReview,
  loadWaveform,
}: {
  tracks: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  selected: ReadonlySet<string>;
  onToggle(item: AssetBrowserItem): void;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  onReview?: AssetBrowserOpenReview;
  trackReview?(item: AssetBrowserItem): AssetBrowserReview;
  loadWaveform?: AssetBrowserWaveformLoader;
}) {
  const durationPrefix = useId();
  const { audio, playback, toggle } = useTrackPlayer(tracks);

  const renderTrack = (item: AssetBrowserItem) => {
    const active = playback?.id === item.id ? playback : undefined;
    const duration = trackTime(item.audio?.duration, !!albums && item.kind === 'sfx');
    const durationId = `${durationPrefix}-${encodeURIComponent(item.id)}`;
    const isSelected = selected.has(item.id);
    const isDisliked = item.state === 'disliked';
    const stateLabel = item.state && browserStateLabels[item.state];
    const label = isDisliked
      ? `${item.name}, disliked`
      : [`Select ${item.name}`, stateLabel].filter(Boolean).join(', ');
    const selectable = {
      'aria-label': label,
      'aria-describedby': duration ? durationId : undefined,
      'aria-pressed': isDisliked ? undefined : isSelected,
      'aria-haspopup': isDisliked ? ('dialog' as const) : undefined,
      onClick: () => onToggle(item),
    };
    const review = trackReview?.(item);
    const reviewing = !!review && !!onReview;
    const Content = reviewing ? GlassButton : 'div';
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
          onClick={() => toggle(item)}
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
          {...(reviewing ? { ...selectable, tone: 'ghost' as const, embedded: true } : {})}
        >
          <span className="asset-browser-track-name">{item.name}</span>
          <TrackWaveform item={item} playback={active} loadWaveform={loadWaveform} />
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
        {review && onReview ? (
          <BrowserReviewCircle review={review} selected={isSelected} onOpen={onReview} />
        ) : (
          <GlassOrb className="asset-browser-track-select" {...selectable}>
            <BrowserMarker item={item} selected={isSelected} />
          </GlassOrb>
        )}
        {onOpenAsset && !reviewing && !isDisliked && (
          <GlassOrb size="sm" aria-label={`Details for ${item.name}`} onClick={() => onOpenAsset(item)}>
            <CatalogueIcon name="info" size={16} />
          </GlassOrb>
        )}
      </GlassRow>
    );
  };

  return (
    <div className="asset-browser-tracks" data-albums={!!albums}>
      {audio}
      {albums
        ? albums.map((album) => <Album key={album.id} album={album} renderTrack={renderTrack} onReview={onReview} />)
        : tracks.map(renderTrack)}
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
        {album.onOpen ? (
          <GlassButton tone="ghost" embedded className="asset-browser-album-identity" onClick={album.onOpen}>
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
            aria-label={review ? `Review ${album.title}` : `Select all of ${album.title}`}
            aria-haspopup={review ? 'dialog' : undefined}
            aria-pressed={album.selected}
            aria-busy={album.selecting || undefined}
            disabled={album.selecting}
            onClick={review && onReview ? (event) => onReview(review, event.currentTarget) : album.onToggle}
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
