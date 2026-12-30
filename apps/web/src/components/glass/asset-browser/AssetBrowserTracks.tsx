import { useId, type ReactNode } from 'react';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane, GlassRow } from '../Glass';
import { GlassMenu } from '../GlassChrome';
import {
  BrowserAssetCircle,
  BrowserImage,
  BrowserReviewCircle,
  itemArtKey,
  reviewLabel,
  SelectAllCircle,
} from './AssetBrowserCards';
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
  bulk,
  selected,
  onToggle,
  onOpenAsset,
  onReview,
  itemReview,
  loadWaveform,
}: {
  tracks: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  bulk?: boolean;
  selected: ReadonlySet<string>;
  onToggle(item: AssetBrowserItem): void;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  onReview: AssetBrowserOpenReview;
  itemReview(item: AssetBrowserItem): AssetBrowserReview;
  loadWaveform?: AssetBrowserWaveformLoader;
}) {
  const durationPrefix = useId();
  const { audio, playback, toggle } = useTrackPlayer(tracks);

  const renderTrack = (item: AssetBrowserItem) => {
    const active = playback?.id === item.id ? playback : undefined;
    const duration = trackTime(item.audio?.duration, !!albums && item.kind === 'sfx');
    const durationId = `${durationPrefix}-${encodeURIComponent(item.id)}`;
    const isSelected = selected.has(item.id);
    const rating = itemReview(item);
    const review = { ...rating, onDetails: onOpenAsset ? () => onOpenAsset(item) : rating.onDetails };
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
            artKey={itemArtKey(item)}
          />
          {item.audio?.src && (
            <span>
              <CatalogueIcon name={active?.playing ? 'pause' : 'play'} size={22} asDrawn />
            </span>
          )}
        </GlassOrb>
        <GlassButton
          tone="ghost"
          embedded
          className="asset-browser-track-content"
          aria-label={reviewLabel(review)}
          aria-describedby={duration ? durationId : undefined}
          aria-haspopup="dialog"
          onClick={(event) => onReview(review, event.currentTarget)}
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
        </GlassButton>
        <BrowserAssetCircle
          item={item}
          bulk={bulk}
          review={review}
          selected={isSelected}
          onToggle={() => onToggle(item)}
          onReview={onReview}
          describedBy={duration ? durationId : undefined}
        />
      </GlassRow>
    );
  };

  return (
    <div className="asset-browser-tracks" data-albums={!!albums}>
      {audio}
      {albums ? (
        albums.map((album) => (
          <Album key={album.id} album={album} bulk={bulk} renderTrack={renderTrack} onReview={onReview} />
        ))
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
const albumRow = 2;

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
  bulk,
  renderTrack,
  onReview,
}: {
  album: AssetBrowserAlbum;
  bulk?: boolean;
  renderTrack(item: AssetBrowserItem): ReactNode;
  onReview: AssetBrowserOpenReview;
}) {
  const art = album.tracks[0]?.image;
  const { review, onOpen } = album;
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
        {onOpen || review ? (
          <GlassButton
            tone="ghost"
            embedded
            className="asset-browser-album-identity"
            data-opens={!!onOpen || undefined}
            aria-label={onOpen ? `${album.title}, ${album.count} tracks` : review && reviewLabel(review)}
            aria-haspopup={onOpen ? undefined : 'dialog'}
            onClick={(event) => (onOpen ? onOpen() : review && onReview(review, event.currentTarget))}
          >
            {identity}
          </GlassButton>
        ) : (
          <div className="asset-browser-album-identity">{identity}</div>
        )}
        <span className="asset-browser-album-count" aria-label={`${album.count} tracks`}>
          {album.count}
        </span>
        {bulk && album.onToggle ? (
          <SelectAllCircle
            title={album.title}
            selected={album.selected}
            selecting={album.selecting}
            review={review}
            onToggle={() => void album.onToggle?.()}
          />
        ) : (
          review && <BrowserReviewCircle action={`Rate all of ${album.title}`} review={review} onOpen={onReview} />
        )}
      </header>
      {album.tracks.map(renderTrack)}
    </GlassPane>
  );
}
